/**
 * LGPD AND ACCESS CHECKS against an ISOLATED copy — `npm run test:lgpd`.
 *
 * Real migrations on an in-memory Postgres (PGlite), the real API handler on 127.0.0.1, and a
 * throwaway auth server that signs tokens here. Nothing reads DATABASE_URL and nothing leaves the
 * machine, so these may do what must never be done to production: forge tokens, probe other
 * people's data and delete accounts.
 */
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

delete process.env.DATABASE_URL;

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
  }
}

const listen = (s: ReturnType<typeof createServer>): Promise<string> =>
  new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

async function main(): Promise<void> {
  // ---- the throwaway auth server -------------------------------------------------------------
  const keys = await generateKeyPair('EdDSA');
  const stranger = await generateKeyPair('EdDSA');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'EdDSA' };
  const authServer = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  process.env.NEON_AUTH_URL = await listen(authServer);
  process.env.ADMIN_USER_IDS = 'robotech-id';
  const token = (sub: string, key = keys.privateKey, exp = '5m'): Promise<string> =>
    new SignJWT({ name: sub }).setProtectedHeader({ alg: 'EdDSA', kid: 'k1' }).setSubject(sub).setIssuedAt().setExpirationTime(exp).sign(key);

  // ---- the database ---------------------------------------------------------------------------
  const { setPoolForTests } = await import('../server/db/pool');
  const db = new PGlite();
  await db.waitReady;
  const query = async (text: string, params: unknown[] = []) => {
    if (params.length === 0) {
      const res = await db.exec(text);
      return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
    }
    return (await db.query(text, params)) as { rows: never[] };
  };
  setPoolForTests({ query, connect: async () => ({ query, release: () => {} }) } as never);
  await (await import('../server/db/migrate')).migrate();
  const { handleApi } = await import('../server/api');

  const api = createServer((req, res) => {
    void handleApi(req, res).then((ours) => {
      if (!ours) res.writeHead(404).end();
    });
  });
  const base = await listen(api);
  const call = async (path: string, who?: string, body?: unknown): Promise<{ status: number; text: string; json: any }> => {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: who ? { authorization: `Bearer ${who}` } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, text, json };
  };

  // ---- the people -----------------------------------------------------------------------------
  // the victim's name is distinctive, so a search of the whole database for it means something
  const people = ['robotech-id', 'vitima-id', 'operadora-id', 'arbitro-id', 'outra-id'];
  const names: Record<string, string> = {
    'robotech-id': 'robotech', 'vitima-id': 'mariazinha', 'operadora-id': 'operadora', 'arbitro-id': 'arbitro', 'outra-id': 'outra',
  };
  for (const id of people) await db.query('insert into profiles (user_id, handle, username) values ($1, $2, $2)', [id, names[id]]);
  await db.query(`update profiles set state = 'SP' where user_id = 'vitima-id'`);

  const side = { score: 10, noFoul: 10, auto: 0, bonusRp: 0 };
  const tournament = (id: string, status: string) => ({
    v: 2, id, name: `Regional ${id}`, kind: 'regional', official: false, season: '2026-27', status, state: 'SP',
    createdAt: new Date().toISOString(), matchesPerTeam: 4, registrationOpen: false, selection: null, playoffAlliances: 0, alliances: [],
    operators: [{ userId: 'operadora-id', name: '@operadora' }],
    referees: [{ userId: 'arbitro-id', name: '@arbitro' }],
    registrations: [{ userId: 'vitima-id', number: 2, name: 'mariazinha', status: 'approved', at: new Date().toISOString(), reason: 'texto sobre mariazinha' }],
    teams: [{ userId: 'vitima-id', number: 2, name: 'mariazinha' }, { userId: 'outra-id', number: 5, name: 'outra' }],
    matches: status === 'setup' ? [] : [{
      id: 'Q1', number: 1, stage: 'qual', code: 'ABCD', red: [2], blue: [5], surrogates: [], status: 'done',
      result: { red: side, blue: side, noShow: [], cards: [], players: [{ name: 'mariazinha', side: 'red' }, { name: 'outra', side: 'blue' }], confirmedBy: 'arbitro' },
    }],
  });
  for (const t of [tournament('torneioa', 'done'), tournament('torneiob', 'setup')]) {
    await db.query('insert into otc_tournaments (id, doc) values ($1, $2)', [t.id, JSON.stringify(t)]);
  }

  const vitima = await token('vitima-id');
  const outra = await token('outra-id');

  // ---- forged and stale tokens ----------------------------------------------------------------
  const enc = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const forged: Record<string, string> = {
    'outra chave': await token('vitima-id', stranger.privateKey),
    'alg none': `${enc({ alg: 'none' })}.${enc({ sub: 'vitima-id', exp: 9999999999 })}.`,
    'HS256 com a chave pública': await new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).setSubject('vitima-id')
      .setExpirationTime('5m').sign(new TextEncoder().encode(JSON.stringify(jwk))),
    expirado: await token('vitima-id', keys.privateKey, '-1m'),
    lixo: 'aaaa.bbbb.cccc',
  };
  for (const [name, t] of Object.entries(forged)) {
    const r = await call('/api/user/export', t);
    check(`token forjado recusado: ${name}`, r.status === 401, r.status);
  }
  check('exportação sem token é recusada', (await call('/api/user/export')).status === 401);

  // ---- admin-only reads -----------------------------------------------------------------------
  for (const p of ['/api/analytics', '/api/state-requests']) {
    check(`anônimo não lê ${p}`, [401, 403].includes((await call(p)).status));
    check(`usuário comum não lê ${p}`, (await call(p, outra)).status === 403);
  }

  // ---- injection and errors -------------------------------------------------------------------
  const evil = encodeURIComponent(`x' or '1'='1`);
  for (const p of [`/api/profile/${evil}`, `/api/user/${evil}`, `/api/users/search?q=${evil}`, `/api/users/search?q=%25%25`, `/api/records?game=${evil}`, `/api/elo?mode=${evil}`, `/api/user/${evil}/matches?type=${evil}&result=${evil}`]) {
    const r = await call(p);
    check(`entrada hostil não quebra: ${p}`, r.status < 500 && !/syntax|postgres|at .*\.ts:/i.test(r.text), [r.status, r.text]);
  }
  check('busca com curingas não lista todo mundo', (await call('/api/users/search?q=%25%25')).json?.users?.length === 0);

  // ---- what the public sees -------------------------------------------------------------------
  const pub = await call('/api/otc/torneioa');
  check('torneio público: sem ID de conta nenhum', pub.status === 200 && people.every((id) => !pub.text.includes(id)), pub.text);
  check('torneio público: nomes da equipe e da arbitragem continuam', pub.text.includes('mariazinha') && pub.text.includes('@arbitro'));
  check('torneio para a operadora: IDs presentes (a tela precisa deles)', (await call('/api/otc/torneioa', await token('operadora-id'))).text.includes('arbitro-id'));
  const prof = await call('/api/profile/mariazinha');
  check('perfil por nome não traz o ID da conta', prof.status === 200 && !prof.text.includes('vitima-id'), prof.text);
  const found = await call('/api/users/search?q=mari');
  check('busca não traz o ID da conta', found.json?.users?.length === 1 && !found.text.includes('vitima-id'), found.text);
  let states = 0;
  for (let i = 0; i < 21; i++) states = (await call('/api/user/state/request', outra, { state: 'RJ' })).status;
  check('pedidos de estado têm limite por conta', states === 429, states);
  check('perfil público não traz e-mail nem configurações', !/@[a-z0-9-]+\.[a-z]{2,}|email|settings/i.test(prof.text), prof.text);

  // ---- portability: the export says what is held ----------------------------------------------
  const exp = await call('/api/user/export', vitima);
  check('exportação responde', exp.status === 200, exp.status);
  check('exportação traz estado e número da equipe', exp.json?.account?.state === 'SP' && typeof exp.json?.account?.teamNumber === 'number', exp.json?.account);
  check('exportação traz os torneios da conta', exp.json?.otc?.tournaments?.length === 2, exp.json?.otc);
  check('exportação não traz o ID de outra conta', ['operadora-id', 'arbitro-id', 'outra-id'].every((id) => !exp.text.includes(id)), exp.text);

  // ---- erasure: nothing names the person afterwards -------------------------------------------
  const del = await call('/api/user/delete', vitima, { confirm: 'DELETE' });
  check('exclusão responde', del.status === 200 && del.json?.deleted === true, del.text);
  check('o token antigo para de valer', (await call('/api/user/export', vitima)).status === 401);
  const tables = (await db.query<{ table_name: string }>(`select table_name from information_schema.tables where table_schema = 'public'`)).rows;
  const left: string[] = [];
  for (const { table_name } of tables) {
    const r = await db.query<{ n: number }>(`select count(*)::int as n from "${table_name}" t where t::text ~ 'vitima-id|mariazinha'`);
    if (r.rows[0].n) left.push(table_name);
  }
  check('nada no banco ainda nomeia a conta apagada', left.length === 0, left);
  const after = (await db.query<{ doc: any }>(`select doc from otc_tournaments where id = 'torneioa'`)).rows[0].doc;
  check('o resultado oficial continua', after.teams.length === 2 && after.teams[0].number === 2 && after.matches[0].result.red.score === 10, after);
  const setup = (await db.query<{ doc: any }>(`select doc from otc_tournaments where id = 'torneiob'`)).rows[0].doc;
  check('em torneio não começado, a inscrição sai', setup.teams.length === 1 && setup.registrations.length === 0, setup);
  const referee = await call('/api/user/delete', await token('arbitro-id'), { confirm: 'DELETE' });
  const after2 = (await db.query<{ doc: any }>(`select doc from otc_tournaments where id = 'torneioa'`)).rows[0].doc;
  check('árbitro apagado sai da lista e da assinatura', referee.status === 200 && after2.referees.length === 0 && after2.matches[0].result.confirmedBy === 'Conta apagada', after2);

  // ---- a namesake keeps their signature (display names are not unique) --------------------------
  for (const id of ['xara1-id', 'xara2-id']) await db.query(`insert into profiles (user_id, handle) values ($1, 'Player')`, [id]);
  const signed = tournament('torneioc', 'done');
  signed.matches[0].result.confirmedBy = 'Player';
  signed.referees = [{ userId: 'xara2-id', name: 'Player' }];
  await db.query('insert into otc_tournaments (id, doc) values ($1, $2)', [signed.id, JSON.stringify(signed)]);
  const signature = async (): Promise<string> =>
    (await db.query<{ doc: any }>(`select doc from otc_tournaments where id = 'torneioc'`)).rows[0].doc.matches[0].result.confirmedBy;
  await call('/api/user/delete', await token('xara1-id'), { confirm: 'DELETE' });
  check('homônimo apagado não leva a assinatura de outro árbitro', (await signature()) === 'Player');
  await call('/api/user/delete', await token('xara2-id'), { confirm: 'DELETE' });
  check('e a do próprio árbitro sai', (await signature()) === 'Conta apagada');

  // ---- suspension reaches the tournaments -----------------------------------------------------
  await db.query(`update profiles set suspended_until = now() + interval '1 day' where user_id = 'operadora-id'`);
  const sus = await call('/api/otc/act', await token('operadora-id'), { op: 'setRegistration', id: 'torneiob', open: true });
  check('conta suspensa não age em torneio', sus.status === 403, [sus.status, sus.text]);

  api.close();
  authServer.close();
  console.log(`${checks - failures}/${checks} verificações de LGPD e acesso passaram`);
  process.exit(failures ? 1 : 0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
