/**
 * OTC (Online Tech Challenge) tournaments — the server half. Fork-only (docs/otc.md).
 *
 * The rules live in `src/net/otcTournament.ts` (pure, tested by `npm run test:otc`). This file
 * is the plumbing around them:
 *  - storage: one JSON document per tournament (migration 0900), changed only under a row lock;
 *  - the HTTP surface (`handleOtcApi`): public reads, and organizer writes guarded by the
 *    `OTC_ADMIN_KEY` secret;
 *  - the hook a finished room calls (`otcOnMatchEnd`): if the room's code belongs to a
 *    tournament match, its score is filed there.
 *
 * Nothing here touches ranked, ELO, records or the DSIM tables. With no `DATABASE_URL` the
 * whole feature is off and every endpoint says so.
 */
import type { IncomingMessage } from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { dbEnabled, q, tx } from './db/pool';
import { generateRoomCode } from '../src/net/roomCode';
import {
  OtcError,
  acceptResult,
  addTeams,
  generateQuals,
  newTournament,
  recordResult,
  removeTeam,
  setAlliances,
  setManualResult,
  setOptions,
  summaryOf,
  viewOf,
  voidMatch,
  type OtcResult,
  type OtcTournament,
} from '../src/net/otcTournament';
import type { Alliance } from '../src/types';
import type { MatchOutcome } from './room';

const ADMIN_KEY = (process.env.OTC_ADMIN_KEY ?? '').trim();

/** constant-time check of the organizer key; always false while the key is unset */
export function otcAdminOk(key: unknown): boolean {
  if (!ADMIN_KEY || typeof key !== 'string' || !key) return false;
  const a = createHash('sha256').update(key).digest();
  const b = createHash('sha256').update(ADMIN_KEY).digest();
  return timingSafeEqual(a, b);
}

const TID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newTournamentId(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += TID_ALPHABET[Math.floor(Math.random() * TID_ALPHABET.length)];
  return s;
}

const isUniqueViolation = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === '23505';

/**
 * Change one tournament atomically: lock its row, run `fn` on the document, record every room
 * code `fn` minted, write it back. A code collision (one in ~10^8) rolls the whole change back
 * and it is retried with fresh codes.
 */
async function mutate(
  id: string,
  fn: (t: OtcTournament, newCode: () => string) => void,
): Promise<OtcTournament> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await tx(async (query) => {
        const rows = await query<{ doc: OtcTournament }>('select doc from otc_tournaments where id = $1 for update', [id]);
        if (!rows.length) throw new OtcError('Torneio não encontrado.');
        const t = rows[0].doc;
        const minted: string[] = [];
        fn(t, () => {
          const c = generateRoomCode();
          minted.push(c);
          return c;
        });
        for (const c of minted) await query('insert into otc_codes (code, tournament_id) values ($1, $2)', [c, id]);
        await query('update otc_tournaments set doc = $2, updated_at = now() where id = $1', [id, JSON.stringify(t)]);
        return t;
      });
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
}

export async function createTournament(
  name: unknown,
  opts: { matchesPerTeam?: number; playoffAlliances?: number; bestOf?: number },
): Promise<OtcTournament> {
  for (let attempt = 0; ; attempt++) {
    const t = newTournament(newTournamentId(), String(name ?? ''), opts, new Date().toISOString());
    try {
      await q('insert into otc_tournaments (id, doc) values ($1, $2)', [t.id, JSON.stringify(t)]);
      return t;
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
}

export async function listTournaments(): Promise<ReturnType<typeof summaryOf>[]> {
  const rows = await q<{ doc: OtcTournament }>('select doc from otc_tournaments order by created_at desc limit 200');
  return rows.map((r) => summaryOf(r.doc));
}

export async function getTournament(id: string): Promise<OtcTournament | null> {
  const rows = await q<{ doc: OtcTournament }>('select doc from otc_tournaments where id = $1', [id]);
  return rows[0]?.doc ?? null;
}

/** how many BONUS ranking points each alliance earned — filled by the room for BIOBUZZ */
export type BonusRp = Record<Alliance, number>;

/**
 * A room finished a match. If its code is a tournament match, file the result there.
 * Never throws into the caller (the room's own persistence runs regardless).
 *
 * A result goes straight to DONE only when the room looks like a real tournament match:
 * BIOBUZZ, four drivers, two per alliance, no bot ever seated. Anything else is filed for the
 * organizer to accept or void, with the reason in words.
 */
export async function otcOnMatchEnd(code: string, o: MatchOutcome): Promise<void> {
  if (!dbEnabled) return;
  try {
    const rows = await q<{ tournament_id: string }>('select tournament_id from otc_codes where code = $1', [code]);
    if (!rows.length) return;
    const flags: string[] = [];
    if ((o.game ?? 'decode') !== 'biobuzz') flags.push(`Jogo errado na sala (${o.game ?? 'decode'}).`);
    if (o.config.kind !== 'versus') flags.push('A sala não era uma partida normal.');
    const red = o.participants.filter((p) => p.alliance === 'red').length;
    const blue = o.participants.filter((p) => p.alliance === 'blue').length;
    if (red !== 2 || blue !== 2) flags.push(`Robôs na sala: ${red} no vermelho, ${blue} no azul (o certo é 2 e 2).`);
    if (o.bots) flags.push('Um bot jogou nessa sala.');
    const result: OtcResult = {
      red: { score: o.result.score.red, bonusRp: o.otcBonusRp?.red ?? 0 },
      blue: { score: o.result.score.blue, bonusRp: o.otcBonusRp?.blue ?? 0 },
      players: o.participants.map((p) => ({ side: p.alliance, name: (p.handle ?? '').slice(0, 40) })),
      bots: !!o.bots,
      flags,
      at: new Date().toISOString(),
    };
    const t = await mutate(rows[0].tournament_id, (doc, newCode) => {
      recordResult(doc, code, result, newCode);
    });
    const m = t.matches.find((x) => x.code === code);
    console.log(
      `[otc] ${t.id} ${m?.id ?? '?'} (${code}): ${result.red.score}-${result.blue.score} → ${m?.status ?? 'ignored'}${flags.length ? ` [${flags.join(' ')}]` : ''}`,
    );
  } catch (e) {
    console.error('[otc] could not file result for room', code, e);
  }
}

// ---------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------

type Json = (code: number, body: unknown) => void;

/** the organizer's write operations, one endpoint: POST /api/otc/admin { key, op, … } */
async function adminOp(body: Record<string, unknown>): Promise<unknown> {
  const op = String(body.op ?? '');
  const id = String(body.id ?? '');
  const match = String(body.match ?? '');
  const now = (): string => new Date().toISOString();
  switch (op) {
    case 'check':
      return { ok: true };
    case 'create': {
      const t = await createTournament(body.name, {
        matchesPerTeam: body.matchesPerTeam as number | undefined,
        playoffAlliances: body.playoffAlliances as number | undefined,
        bestOf: body.bestOf as number | undefined,
      });
      return viewOf(t);
    }
    case 'delete': {
      await q('delete from otc_tournaments where id = $1', [id]);
      return { ok: true };
    }
    case 'options':
      return viewOf(
        await mutate(id, (t) =>
          setOptions(t, {
            name: body.name as string | undefined,
            matchesPerTeam: body.matchesPerTeam as number | undefined,
            playoffAlliances: body.playoffAlliances as number | undefined,
            bestOf: body.bestOf as number | undefined,
          }),
        ),
      );
    case 'addTeams': {
      const teams = Array.isArray(body.teams) ? (body.teams as { number: unknown; name: unknown }[]).slice(0, 100) : [];
      return viewOf(await mutate(id, (t) => addTeams(t, teams)));
    }
    case 'removeTeam':
      return viewOf(await mutate(id, (t) => removeTeam(t, Number(body.number))));
    case 'generate':
      return viewOf(await mutate(id, (t, nc) => generateQuals(t, Math.floor(Math.random() * 2 ** 31), nc)));
    case 'accept':
      return viewOf(await mutate(id, (t, nc) => acceptResult(t, match, nc)));
    case 'manual':
      return viewOf(
        await mutate(id, (t, nc) =>
          setManualResult(
            t,
            match,
            (body.red ?? {}) as { score: unknown; bonusRp?: unknown },
            (body.blue ?? {}) as { score: unknown; bonusRp?: unknown },
            now(),
            nc,
          ),
        ),
      );
    case 'void':
      return viewOf(await mutate(id, (t, nc) => voidMatch(t, match, nc)));
    case 'alliances':
      return viewOf(await mutate(id, (t, nc) => setAlliances(t, body.alliances, nc)));
    default:
      throw new OtcError('Operação desconhecida.');
  }
}

/**
 * `/api/otc…` routes. Returns false when the path is not ours.
 *   GET  /api/otc          → { enabled, admin, tournaments }
 *   GET  /api/otc/<id>     → OtcView
 *   POST /api/otc/admin    → organizer operation (body carries `key`)
 */
export async function handleOtcApi(
  req: IncomingMessage,
  url: URL,
  json: Json,
  readBody: (req: IncomingMessage) => Promise<string>,
): Promise<boolean> {
  const p = url.pathname;
  if (p !== '/api/otc' && !p.startsWith('/api/otc/')) return false;
  if (!dbEnabled) {
    json(503, { error: 'Os torneios precisam do banco de dados (DATABASE_URL), que não está configurado.', code: 'otc_off' });
    return true;
  }
  if (req.method === 'GET' && p === '/api/otc') {
    json(200, { enabled: true, admin: !!ADMIN_KEY, tournaments: await listTournaments() });
    return true;
  }
  if (req.method === 'POST' && p === '/api/otc/admin') {
    let body: Record<string, unknown>;
    try {
      const raw = JSON.parse(await readBody(req)) as unknown;
      body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    } catch {
      json(400, { error: 'Pedido inválido.' });
      return true;
    }
    if (!otcAdminOk(body.key)) {
      // a wrong key costs a moment, so guessing it from a script is slow
      await new Promise((r) => setTimeout(r, 600));
      json(403, { error: ADMIN_KEY ? 'Senha de organizador incorreta.' : 'O servidor não tem OTC_ADMIN_KEY configurada.' });
      return true;
    }
    try {
      json(200, await adminOp(body));
    } catch (e) {
      if (e instanceof OtcError) json(400, { error: e.message });
      else throw e;
    }
    return true;
  }
  const m = p.match(/^\/api\/otc\/([a-z0-9]{4,16})$/);
  if (req.method === 'GET' && m) {
    const t = await getTournament(m[1]);
    if (!t) json(404, { error: 'Torneio não encontrado.' });
    else json(200, viewOf(t));
    return true;
  }
  json(404, { error: 'unknown endpoint' });
  return true;
}
