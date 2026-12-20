/**
 * Local tournament server for trying /torneio by hand — NOT production.
 * PGlite (Postgres in memory, wiped on exit) + the real migrations + the real `handleOtcApi`.
 * There is no login: the account "asking" is chosen at http://localhost:8787/__as .
 *
 *   npx tsx scripts/otc-devserver.ts        then open the `dev-net` client (port 5190)
 */
import { createServer, type IncomingMessage } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { setPoolForTests, type DbPool } from '../server/db/pool';

const PORT = Number(process.env.PORT || 8787);
const ACCOUNTS = ['robotech', 'op1', 'op2', 'ref1', ...Array.from({ length: 12 }, (_, i) => `equipe${i + 1}`)];
let current = 'robotech';

function adapt(db: PGlite): DbPool {
  const query = async (text: string, params: unknown[] = []) => {
    if (params.length === 0) {
      const res = await db.exec(text);
      return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
    }
    return (await db.query(text, params)) as { rows: never[] };
  };
  return { query: query as DbPool['query'], connect: async () => ({ query: query as DbPool['query'], release: () => {} }) };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, bad) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => ok(s));
    req.on('error', bad);
  });
}

async function main(): Promise<void> {
  process.env.ADMIN_USER_IDS = 'robotech';
  const db = new PGlite();
  await db.waitReady;
  setPoolForTests(adapt(db));
  const { migrate } = await import('../server/db/migrate');
  const otc = await import('../server/otc');
  await migrate();
  for (const u of ACCOUNTS) await db.query('insert into profiles (user_id, handle, username) values ($1, $1, $1)', [u]);
  const as = (u: string) => ({ userId: u, name: u, admin: u === 'robotech' });
  // every account is a team numbered at creation (0905); the dev accounts get FTC-looking numbers
  for (let i = 1; i <= 12; i++) await db.query('update profiles set team_number = $2 where user_id = $1', [`equipe${i}`, 30000 + i]);
  // regionals by state (0906/0908): equipe1–6 are from Sergipe, 7–10 from Alagoas, 11–12 chose none
  for (let i = 1; i <= 10; i++) await db.query('update profiles set state = $2 where user_id = $1', [`equipe${i}`, i <= 6 ? 'SE' : 'AL']);
  otc.setOtcCallerForTest(() => as(current));

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
  };
  createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    const json = (code: number, body: unknown): void => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...cors });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return void (res.writeHead(204, cors), res.end());
    if (url.pathname === '/__as') {
      const u = url.searchParams.get('u');
      if (u && ACCOUNTS.includes(u)) current = u;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<meta charset=utf-8><body style="font:16px system-ui;padding:24px"><h2>Conta atual: ${current}</h2>` +
          ACCOUNTS.map((a) => `<a href="/__as?u=${a}" style="display:inline-block;margin:4px 8px">${a === current ? '<b>' + a + '</b>' : a}</a>`).join('') +
          '<p>Troque aqui e recarregue a página do torneio (porta 5190).</p>',
      );
      return;
    }
    try {
      if (await otc.handleOtcApi(req, url, json, readBody)) return;
    } catch (e) {
      return json(500, { error: String((e as Error).message) });
    }
    json(404, { error: 'not here (servidor de teste só de torneios)' });
  }).listen(PORT, () => console.log(`[otc-dev] http://localhost:${PORT}  — trocar conta: http://localhost:${PORT}/__as`));
}

void main();
