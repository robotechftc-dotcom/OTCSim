/**
 * GAME-SOCKET SAFETY CHECKS — `npm run test:wssec`. Fast, no database, nothing remote.
 *
 *  1. the pure rules of `server/limits.ts`, with an injected clock;
 *  2. a REAL server started on a loopback port, asked to refuse malformed frames, a second
 *     simultaneous join, a socket flood past the cap and an unknown origin, and to keep serving.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';
import {
  Budget,
  KeyedCount,
  SocketBudgets,
  clientKey,
  coerceAccessMs,
  coerceRoomConfig,
  costlyKind,
  envLimit,
  isQueueMode,
  originAllowed,
  parseClientMsg,
  parseOrigins,
  recommendedRooms,
  wireRoomCode,
  wireTag,
} from '../server/limits';
import { LanSignalling, MAX_LAN_HOSTS_PER_USER } from '../server/lanSignal';
import { generateRoomCode } from '../src/net/roomCode';

let failures = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`);
};

// ---- whose connection is it
check('address: a direct client is itself, whatever header it sends', clientKey('200.1.2.3', '9.9.9.9') === '200.1.2.3');
check('address: behind our proxy the LAST forwarded entry counts', clientKey('::ffff:172.17.0.1', '9.9.9.9, 200.1.2.3') === '200.1.2.3');
check('address: behind a proxy with no header there is no bucket (never the proxy itself)', clientKey('127.0.0.1', undefined) === null);
check('address: a private forwarded entry is no bucket either', clientKey('127.0.0.1', '192.168.0.9') === null);
check('address: garbage in the header is no bucket', clientKey('127.0.0.1', 'x'.repeat(500)) === null);
check('address: IPv6 is bucketed by /64', clientKey('2804:14c:1::5', undefined) === clientKey('2804:14c:1:0:aa:bb:cc:dd', undefined));
check('address: ...and two /64s are two buckets', clientKey('2804:14c:1:1::5', undefined) !== clientKey('2804:14c:1:2::5', undefined));

// ---- counts and budgets
{
  const c = new KeyedCount(2);
  c.take('a');
  c.take('a');
  check('count: full at the cap, for that key only', c.full('a') && !c.full('b') && !c.full(null));
  c.give('a');
  c.give('a');
  check('count: everything given back leaves nothing behind', !c.full('a') && c.size === 0);
  const b = new Budget(3, 1, 0);
  check('budget: a burst passes, then it refuses', b.spend(0) && b.spend(0) && b.spend(0) && !b.spend(0));
  check('budget: it refills with time, up to the burst', b.spend(1000) && !b.spend(1000));
  const s = new SocketBudgets(0);
  while (s.spend('report', 0));
  check('budget: running out of reports does not stop a join', s.spend('enter', 0));
  check('budget: driving is never charged to a small budget', costlyKind('input') === null && costlyKind('ping') === null && costlyKind('update') === null);
  check('budget: entering a room or queue is', costlyKind('join') === 'enter' && costlyKind('queue') === 'enter');
}

// ---- shapes off the wire
for (const raw of ['null', '5', '"x"', '[]', '{}', '{"t":1}', '{', `{"t":"${'x'.repeat(40)}"}`]) {
  check(`frame: refused ${raw.slice(0, 16)}`, parseClientMsg(raw) === null);
}
check('frame: a real one passes', parseClientMsg('{"t":"ping","ts":1}')?.t === 'ping');
for (const good of [generateRoomCode(), 'iad-1v103f2a', 'rec-ab12cd3']) check(`room code: ${good} is legal`, wireRoomCode(good) === good.toLowerCase());
for (const bad of [undefined, 5, {}, '', 'a b', 'a\nb', 'x'.repeat(65)]) check(`room code: refused ${JSON.stringify(bad)?.slice(0, 16)}`, wireRoomCode(bad) === null);
{
  const cfg = coerceRoomConfig({ kind: 'record', record: 'duo', game: 'biobuzz', physics: '3d', junk: 'x' });
  check('config: known fields survive', cfg.kind === 'record' && cfg.record === 'duo' && cfg.game === 'biobuzz' && cfg.physics === '3d');
  check('config: unknown fields do not', !('junk' in cfg));
  const odd = coerceRoomConfig({ kind: 'constructor', record: 7, game: '__proto__' });
  check('config: nonsense is a DECODE versus room', odd.kind === 'versus' && odd.record === undefined && odd.game === 'decode');
  check('config: absent is the default room', coerceRoomConfig(undefined).kind === 'versus');
}
check('queue: only the two real modes', isQueueMode('1v1') && isQueueMode('2v2') && !isQueueMode('constructor') && !isQueueMode(undefined));
check('latency: only a finite, non-negative number', coerceAccessMs(40) === 40 && [NaN, Infinity, -5, '9', null].every((x) => coerceAccessMs(x) === 0));
check('tag: cut to length, non-strings dropped', wireTag('abcdef', 3) === 'abc' && wireTag({}, 3) === undefined);
check('env: unset or nonsense keeps the default, 0 lifts the cap', envLimit(undefined, 9) === 9 && envLimit('x', 9) === 9 && envLimit('0', 9) === Infinity && envLimit('5', 9) === 5);
check('origin: an empty list allows everyone', originAllowed('https://evil.example', []));
{
  const list = parseOrigins('https://A.example/, https://b.example');
  check('origin: a list allows its own, and non-browsers', originAllowed('https://a.example', list) && originAllowed(undefined, list));
  check('origin: ...and refuses the rest', !originAllowed('https://c.example', list));
}
check('capacity: workers raise the recommendation until the socket thread caps it', recommendedRooms(0).playing < recommendedRooms(3).playing && recommendedRooms(20).playing === recommendedRooms(60).playing);

// ---- LAN rendezvous
{
  const sig = new LanSignalling();
  const claim = (i: number, uid: string) => sig.claim({ id: `s${i}`, send: () => {} }, generateRoomCode(), uid, () => false);
  let ok = 0;
  for (let i = 0; i < MAX_LAN_HOSTS_PER_USER + 3; i++) if (claim(i, 'u1').ok) ok++;
  check('lan: one account cannot take every hosting slot', ok === MAX_LAN_HOSTS_PER_USER, `${ok}`);
  check('lan: another account still can host', claim(99, 'u2').ok);
  const bad = sig.join({ id: 'g', send: () => {} }, 5 as unknown as string);
  check('lan: a code that is not text is a bad code, not a crash', !bad.ok && bad.reason === 'badcode');
}

// ---- a real server on loopback
const freePort = (): Promise<number> =>
  new Promise((res) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
type Msg = { t: string; message?: string };

async function live(): Promise<void> {
  const port = await freePort();
  // no database, no accounts, no region: nothing here can reach anything outside this machine
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), MAX_SOCKETS: '6', ALLOWED_ORIGINS: 'https://ok.example' };
  for (const k of ['DATABASE_URL', 'NEON_AUTH_URL', 'NEON_AUTH_JWKS_URL', 'FLY_REGION', 'SERVER_REGION', 'SIM_WORKERS', 'MAX_ROOMS', 'SERVE_CLIENT', 'LAN_MODE', 'GITHUB_TOKEN', 'DISCORD_BOT_TOKEN']) delete env[k];
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout?.on('data', (d) => (log += d));
  child.stderr?.on('data', (d) => (log += d));
  const open = (origin?: string): Promise<{ ws: WebSocket; got: Msg[]; status: number }> =>
    new Promise((res) => {
      const got: Msg[] = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
      ws.on('message', (d) => got.push(JSON.parse(String(d)) as Msg));
      ws.on('open', () => res({ ws, got, status: 101 }));
      ws.on('unexpected-response', (_q, r) => {
        ws.on('error', () => {});
        ws.terminate();
        res({ ws, got, status: r.statusCode ?? 0 });
      });
      ws.on('error', () => {});
    });
  const capRooms = async (): Promise<number> => ((await (await fetch(`http://127.0.0.1:${port}/api/perf`)).json()) as { capRooms: number }).capRooms;
  try {
    for (let i = 0; i < 120 && !log.includes('matches enabled'); i++) await sleep(250);
    check('server: it booted', log.includes('matches enabled'), log.slice(-300));
    check('server: the boot log states the room cap and a recommendation', /room cap: none .*recommended MAX_ROOMS=\d+/.test(log));

    const a = await open('https://ok.example');
    check('server: a listed origin connects', a.status === 101);
    check('server: an unlisted one is refused', (await open('https://no.example')).status === 403);

    for (const f of ['null', '5', '[]', '{"t":"queue","mode":"constructor"}', '{"t":"rejoin","room":5}', '{"t":"spectate"}', '{"t":"abandon"}']) a.ws.send(f);
    a.ws.send('{"t":"join","room":{}}');
    await sleep(400);
    check('server: malformed frames raise nothing', !/uncaughtException|unhandledRejection|error handling/.test(log), log.slice(-300));
    check('server: a bad room code is answered in words', a.got.some((m) => m.t === 'error' && /código de sala/.test(m.message ?? '')));

    a.ws.send(JSON.stringify({ t: 'join', room: 'aaa222', player: {} }));
    a.ws.send(JSON.stringify({ t: 'join', room: 'bbb222', player: {} }));
    await sleep(500);
    check('server: two joins at once seat the socket once', a.got.filter((m) => m.t === 'welcome').length === 1);
    check('server: ...and open one room', (await capRooms()) === 1);
    a.ws.close();
    await sleep(300);
    check('server: ...which goes when its only player leaves', (await capRooms()) === 0);

    const held = [];
    for (let i = 0; i < 6; i++) held.push(await open());
    check('server: sockets are accepted up to MAX_SOCKETS', held.every((h) => h.status === 101));
    check('server: the next one is refused with 503', (await open()).status === 503);
    held[0].ws.close();
    await sleep(300);
    check('server: a freed place can be used again', (await open()).status === 101);
    check('server: /health still answers', (await (await fetch(`http://127.0.0.1:${port}/health`)).text()) === 'ok');
    for (const h of held) h.ws.terminate();
  } finally {
    child.kill();
  }
}

void live()
  .catch((e) => check('server: the live half ran', false, String(e)))
  .finally(() => {
    console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
    process.exit(failures ? 1 : 0);
  });
