/**
 * AN IDLE CONNECTION MUST NOT KEEP THE DATABASE AWAKE — `npm run test:idle`.
 *
 * Boots the real server on an in-memory Postgres, connects a socket that does nothing, and counts
 * the statements that reach the database. Neon's compute sleeps after five minutes without one
 * and the plan allows 100 hours of it a month, so a timer that queries is a bill, not a detail.
 */
import { PGlite } from '@electric-sql/pglite';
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
  ws.close();
  await sleep(6000);
  check('the count goes back to zero', (await get('/api/presence?full=1')).online === 0);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
