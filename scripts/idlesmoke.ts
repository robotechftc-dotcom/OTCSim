/**
 * AN IDLE CONNECTION MUST NOT KEEP THE DATABASE AWAKE — `npm run test:idle`.
 *
 * Boots the real server on an in-memory Postgres, connects a socket that does nothing, and counts
 * the statements that reach the database. Neon's compute sleeps after five minutes without one
 * and the plan allows 100 hours of it a month, so a timer that queries is a bill, not a detail.
 */
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import WebSocket from 'ws';

for (const k of ['DATABASE_URL', 'NEON_AUTH_URL', 'NEON_AUTH_JWKS_URL', 'FLY_MACHINE_ID', 'FLY_REGION', 'SERVER_REGION', 'PRIMARY_REGION', 'SERVE_CLIENT', 'LAN_MODE', 'GITHUB_TOKEN', 'DISCORD_BOT_TOKEN']) delete process.env[k];
// `IDLE_FLY=1` runs it as one machine of several: the table is needed there, so it must query
if (process.env.IDLE_FLY === '1') process.env.FLY_MACHINE_ID = 'm1';
const PORT = 20000 + Math.floor(Math.random() * 20000);
process.env.PORT = String(PORT);
process.env.SIM_WORKERS = '0';

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failures++;
  console.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const get = async (p: string): Promise<any> => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();

async function main(): Promise<void> {
  const quiet = console.log;
  console.log = () => {};
  // a throwaway auth server, so two accounts can sign in
  const keys = await generateKeyPair('EdDSA');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'EdDSA' };
  const auth = createServer((_q, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] })));
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', r));
  process.env.NEON_AUTH_URL = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`;
  const token = (sub: string): Promise<string> =>
    new SignJWT({ name: sub }).setProtectedHeader({ alg: 'EdDSA', kid: 'k1' }).setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);

  const { setPoolForTests } = await import('../server/db/pool');
  const db = new PGlite();
  await db.waitReady;
  const seen: string[] = [];
  const query = async (text: string, params: unknown[] = []) => {
    seen.push(text.replace(/\s+/g, ' ').trim().slice(0, 70));
    if (params.length === 0) {
      const res = await db.exec(text);
      return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
    }
    return (await db.query(text, params)) as { rows: never[] };
  };
  setPoolForTests({ query, connect: async () => ({ query, release: () => {} }) } as never);
  await import('../server/index');
  for (let i = 0; i < 80 && !(await get('/api/presence').then(() => true, () => false)); i++) await sleep(250);
  await sleep(5000); // the boot jobs

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  await new Promise((r) => ws.on('open', r));
  await sleep(6000);
  seen.length = 0;
  for (let i = 0; i < 8; i++) {
    await get('/api/presence');
    await get('/api/status');
    await get('/api/live');
    await sleep(3000);
  }
  const online = (await get('/api/presence?full=1')).online as number;
  console.log = quiet;
  if (process.env.IDLE_FLY === '1') check('several machines still share the table', seen.some((s) => /presence/.test(s)), seen.length);
  else check('24 s of an idle connection and its polls reach the database zero times', seen.length === 0, seen);
  check('...and the online count is still real', online === 1, online);

  // an admin's write must still be seen at once, not an hour later
  const site = await import('../server/siteState');
  await site.addBanner({ kind: 'info', message: 'teste', startsAt: null, endsAt: null, game: null, channel: null } as never, 'adm');
  check('a new banner shows on the next poll', ((await get('/api/status')).banners as unknown[]).length === 1);

  // ---- the friends poll: every 20 s per player, and the heartbeat too ----
  const T: Record<string, string> = {};
  for (const id of ['ana', 'bia', 'caio']) {
    T[id] = await token(id);
    await db.query('insert into profiles (user_id, handle, username) values ($1, $1, $2)', [id, `${id}time`]);
  }
  await db.query(`insert into friendships (user_low, user_high) values ('ana', 'bia')`);
  const api = async (who: string, path: string, body?: unknown): Promise<any> =>
    (
      await fetch(`http://127.0.0.1:${PORT}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${T[who]}` },
        body: body ? JSON.stringify(body) : undefined,
      })
    ).json();
  const friends = (who: string, a = 'menu'): Promise<any> => api(who, `/api/friends?a=${a}&g=biobuzz`);
  const repo = await import('../server/db/repo');
  const seesBia = async (): Promise<any> => (await friends('ana')).friends[0];

  await friends('ana');
  await friends('bia', 'match');
  await friends('ana');
  await sleep(1500);
  seen.length = 0;
  let last: any;
  for (let i = 0; i < 10; i++) {
    last = await seesBia();
    await friends('bia', 'match');
  }
  const polls = seen.filter((t) => /user_presence|friend|profiles|room_invites/.test(t));
  if (process.env.IDLE_FLY === '1') check('several machines: the friends poll still asks the database', polls.length >= 20, polls.length);
  else check('20 friends polls reach the database zero times', polls.length === 0, polls);
  check('...and a friend is online, with what they are doing', last?.online === true && last.activity === 'match' && last.game === 'biobuzz', last);

  await api('bia', '/api/friends/status', { status: 'invisible' });
  await friends('bia', 'match');
  last = await seesBia();
  check('an invisible friend reads as offline at once, with no trace', last?.online === false && last.activity === null && last.offlineSeconds === null && !JSON.stringify(last).includes('hidden'), last);
  await api('bia', '/api/friends/status', { status: 'dnd' });
  await friends('bia', 'lobby');
  last = await seesBia();
  check('...and comes back when they stop hiding', last?.online === true && last.status === 'dnd' && last.activity === 'lobby', last);

  await friends('caio');
  await api('caio', '/api/friends/request', { username: 'anatime' });
  check('a new request shows on the very next poll', (await friends('ana')).incoming.length === 1);
  await api('ana', '/api/friends/accept', { username: 'caiotime' });
  check('...and so does the accepted friendship, on both sides', (await friends('ana')).friends.length === 2 && (await friends('caio')).friends.length === 1);
  await repo.setHandle('bia', 'Bia Nova');
  check('a renamed friend shows the new name', (await friends('ana')).friends.some((f: any) => f.handle === 'Bia Nova'));
  await api('ana', '/api/friends/invite', { username: 'biatime', room: 'ABCD', game: 'biobuzz', kind: 'versus' });
  check('a challenge arrives on the next poll', (await friends('bia')).invites.length === 1);
  await api('ana', '/api/friends/remove', { username: 'caiotime' });
  check('a removed friend is gone from both lists', (await friends('ana')).friends.length === 1 && (await friends('caio')).friends.length === 0);
  check('a stranger sees nobody', (await friends('caio')).friends.length === 0);

  if (process.env.IDLE_FLY !== '1') {
    const row = async (id: string): Promise<any> => (await db.query('select extract(epoch from now() - last_seen_at) as s, activity from user_presence where user_id = $1', [id])).rows[0];
    await friends('caio', 'lobby');
    check('somebody still here is not written down', (await repo.flushSeen()) === 0);
    const wrote = await repo.flushSeen(true);
    const c = await row('caio');
    check('stopping writes down when everybody was last seen', wrote >= 3 && Number(c?.s) < 5 && c.activity === 'lobby', [wrote, c]);
    check('...once', (await repo.flushSeen(true)) === 0);
    const later = Date.now() + 70_000;
    await friends('caio');
    check('a player who left is written down while the database is awake', (await repo.flushSeen(false, later)) === 1);
    // deleted while still in memory: nothing may bring the account's row back
    await friends('caio');
    await api('caio', '/api/user/delete', { confirm: 'DELETE' });
    await repo.flushSeen(true);
    check('a deleted account leaves no presence behind', (await row('caio')) === undefined);
    // the memory's answer and the table's must be the same answer
    await friends('bia', 'lobby');
    const mem = await repo.listFriends('ana');
    await repo.flushSeen(true);
    repo.setSoloPresence(false);
    const sql = await repo.listFriends('ana');
    repo.setSoloPresence(true);
    check('memory and database give the same friends list', JSON.stringify({ ...mem, sent: 0 }) === JSON.stringify({ ...sql, sent: 0 }), [mem.friends, sql.friends]);
  }
  ws.close();
  await sleep(6000);
  check('the count goes back to zero', (await get('/api/presence?full=1')).online === 0);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
