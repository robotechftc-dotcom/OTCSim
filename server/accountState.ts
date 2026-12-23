/**
 * OTC: THE PLAYER'S STATE (UF) — the HTTP half. Fork-only (docs/otc.md, migrations 0906/0907).
 *
 *   GET  /api/user/state                     { state, request }   your state + latest request
 *   POST /api/user/state          {state}    set it ONCE (the gate after the first login)
 *   POST /api/user/state/request  {state, reason?}   ask the admin for a change
 *   POST /api/user/state/cancel              withdraw your pending request
 *   GET  /api/state-requests?status=pending|decided        admin: the queue / the history
 *   POST /api/state-requests/decide {id, approve, note?}   admin: approve or reject
 *
 * The rules live in `server/db/repo.ts` (`setInitialState`, `requestStateChange`,
 * `decideStateRequest`); this file authenticates, validates the UF with `cleanUf` and words the
 * refusals. The admin routes are NOT under `/api/admin/` because that prefix is dispatched by
 * `server/index.ts` before `handleApi` ever runs; they check `ADMIN_IDS` themselves, and every
 * decision is written to `admin_audit` like the console's other actions.
 */
import type { IncomingMessage } from 'node:http';
import { verifyAuthToken } from './auth';
import { ADMIN_IDS } from './staff';
import { STATE_WRITES, TOO_FAST, uploadRateOk } from './limits';
import { dbEnabled } from './db/pool';
import {
  cancelStateRequest,
  cleanStateRequestText,
  decideStateRequest,
  ensureProfile,
  listStateRequests,
  myStateInfo,
  requestStateChange,
  setInitialState,
  writeAudit,
} from './db/repo';
import { cleanUf, stateName } from '../src/net/otcPanel';

type Json = (code: number, body: unknown) => void;
type ReadBody = (req: IncomingMessage) => Promise<string>;

function bearer(req: IncomingMessage): string | undefined {
  const auth = req.headers['authorization'];
  return typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
}

async function body(req: IncomingMessage, read: ReadBody): Promise<Record<string, unknown> | null> {
  try {
    const v = JSON.parse(await read(req)) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const PATHS = new Set([
  '/api/user/state',
  '/api/user/state/request',
  '/api/user/state/cancel',
  '/api/state-requests',
  '/api/state-requests/decide',
]);

export async function handleAccountStateApi(req: IncomingMessage, url: URL, json: Json, read: ReadBody): Promise<boolean> {
  if (!PATHS.has(url.pathname)) return false;
  if (!dbEnabled) return json(503, { error: 'Este servidor não tem banco de dados.' }), true;
  const user = await verifyAuthToken(bearer(req));
  if (!user) return json(401, { error: 'Entre na sua conta.' }), true;

  // the player's three writes share one budget; the admin's queue is not the player's
  if (req.method === 'POST' && url.pathname.startsWith('/api/user/') && !uploadRateOk('state', user.userId, STATE_WRITES)) {
    return json(429, { error: TOO_FAST }), true;
  }

  // ---- the player's own ------------------------------------------------------------------
  if (url.pathname === '/api/user/state' && req.method === 'GET') {
    await ensureProfile(user.userId, user.handle);
    return json(200, await myStateInfo(user.userId)), true;
  }

  if (url.pathname === '/api/user/state' && req.method === 'POST') {
    const b = await body(req, read);
    const uf = cleanUf(b?.state);
    if (!uf) return json(400, { error: 'Escolha um estado da lista.' }), true;
    await ensureProfile(user.userId, user.handle);
    const r = await setInitialState(user.userId, uf);
    if (r.ok) return json(200, { state: r.state }), true;
    if (r.reason === 'locked') {
      return (
        json(409, {
          error: `Seu estado já está definido (${stateName(r.state) ?? r.state}). Para mudar, peça ao administrador no fim da página da conta.`,
          state: r.state,
        }),
        true
      );
    }
    return json(404, { error: 'Conta não encontrada.' }), true;
  }

  if (url.pathname === '/api/user/state/request' && req.method === 'POST') {
    const b = await body(req, read);
    const uf = cleanUf(b?.state);
    if (!uf) return json(400, { error: 'Escolha um estado da lista.' }), true;
    await ensureProfile(user.userId, user.handle);
    const r = await requestStateChange(user.userId, uf, cleanStateRequestText(b?.reason));
    if (r.ok) return json(200, { request: r.request }), true;
    const words: Record<typeof r.reason, [number, string]> = {
      no_state: [409, 'Escolha seu estado primeiro.'],
      same: [400, 'Esse já é o seu estado.'],
      pending: [409, 'Você já tem um pedido em análise. Espere a resposta ou cancele o pedido.'],
      missing: [404, 'Conta não encontrada.'],
    };
    const [code, error] = words[r.reason];
    return json(code, { error }), true;
  }

  if (url.pathname === '/api/user/state/cancel' && req.method === 'POST') {
    return json(200, { cancelled: await cancelStateRequest(user.userId) }), true;
  }

  // ---- the admin's -----------------------------------------------------------------------
  if (!ADMIN_IDS.has(user.userId)) return json(403, { error: 'Só o administrador pode fazer isso.' }), true;

  if (url.pathname === '/api/state-requests' && req.method === 'GET') {
    const status = url.searchParams.get('status') === 'decided' ? 'decided' : 'pending';
    return json(200, { requests: await listStateRequests(status) }), true;
  }

  if (url.pathname === '/api/state-requests/decide' && req.method === 'POST') {
    const b = await body(req, read);
    const id = typeof b?.id === 'string' || typeof b?.id === 'number' ? String(b.id) : '';
    if (typeof b?.approve !== 'boolean') return json(400, { error: 'bad request' }), true;
    const note = cleanStateRequestText(b?.note);
    const r = await decideStateRequest(id, user.userId, b.approve, note);
    if (!r.ok) {
      return json(r.reason === 'decided' ? 409 : 404, { error: r.reason === 'decided' ? 'Esse pedido já foi decidido.' : 'Pedido não encontrado.' }), true;
    }
    await writeAudit({
      adminId: user.userId,
      action: b.approve ? 'state.approve' : 'state.reject',
      targetUser: r.request.userId,
      targetId: r.request.id,
      detail: { from: r.request.fromState, to: r.request.toState },
      note,
    });
    return json(200, { request: r.request }), true;
  }

  return json(405, { error: 'method not allowed' }), true;
}
