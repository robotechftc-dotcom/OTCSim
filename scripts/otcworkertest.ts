/**
 * OTC — A TOURNAMENT MATCH ON THE REAL SERVER, IN-PROCESS AND ON ROOM WORKERS.
 *
 *   npm run test:otcworkers              the short run, SIM_WORKERS=0 and 2 side by side (~40 s)
 *   npm run test:otcworkers -- --full    ...and a whole match played to the end (~4 min)
 *   npx tsx scripts/otcworkertest.ts --serve=2 --out=<file>
 *                                        leave the server up with a drawn tournament and write
 *                                        its address, tokens and match codes to <file>
 *
 * `server/index.ts` itself, over real sockets and the real HTTP API, with Postgres in memory
 * (PGlite) and a JWKS of its own, so the join door, the schedule's sides and the referee's
 * buttons are the production path. Every check has to pass on both, which is the point: a
 * tournament room used to exist only with SIM_WORKERS=0.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { WebSocket } from 'ws';
import { setPoolForTests, type DbPool } from '../server/db/pool';
import { CLIENT_CAPS, quantizeCommand, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import type { OtcMatch, OtcView } from '../src/net/otcTournament';
import type { OtcRoomState } from '../server/otc';
import { DEFAULT_ASSISTS, DEFAULT_SPEC } from '../src/sim/spawn';
import type { Alliance } from '../src/types';

const arg = (k: string): string | undefined => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const FULL = process.argv.includes('--full');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** no argument: run the two servers as children, so neither shares this process's modules */
if (!arg('workers') && !arg('serve')) {
  const self = fileURLToPath(import.meta.url);
  const run = (n: number): Promise<number> =>
    new Promise((done) => {
      const p = spawn(process.execPath, ['--import', 'tsx', self, `--workers=${n}`, ...(FULL ? ['--full'] : [])], { stdio: 'inherit' });
      p.on('exit', (c) => done(c ?? 1));
    });
  const codes = await Promise.all([run(0), run(2)]);
  process.exit(codes.some((c) => c !== 0) ? 1 : 0);
}

const WORKERS = Number(arg('workers') ?? arg('serve'));
const TAG = `[SIM_WORKERS=${WORKERS}]`;
let checks = 0;
let failures = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (ok) return;
  failures++;
  console.log(`FAIL ${TAG} ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)?.slice(0, 400)}`}`);
}
async function until<T>(get: () => T | Promise<T>, ok: (v: T) => boolean, ms: number): Promise<T> {
  const end = Date.now() + ms;
  let v = await get();
  while (!ok(v) && Date.now() < end) {
    await sleep(100);
    v = await get();
  }
  return v;
}

// ---- the server ---------------------------------------------------------------------------

const { publicKey, privateKey } = await generateKeyPair('EdDSA');
const jwk = { ...(await exportJWK(publicKey)), alg: 'EdDSA', use: 'sig', kid: 'otcw' };
const auth = createServer((_q, r) => r.end(JSON.stringify({ keys: [jwk] })));
await new Promise<void>((r) => auth.listen(0, '127.0.0.1', r));
const authUrl = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`;
/** a free port for the game server, which wants a number up front */
const probe = createServer();
await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
const port = (probe.address() as AddressInfo).port;
await new Promise<void>((r) => probe.close(() => r()));

const db = new PGlite();
await db.waitReady;
const query = async (text: string, params: unknown[] = []): Promise<{ rows: never[] }> => {
  if (params.length) return (await db.query(text, params)) as { rows: never[] };
  const res = await db.exec(text);
  return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
};
setPoolForTests({ query: query as DbPool['query'], connect: async () => ({ query: query as DbPool['query'], release: () => {} }) });

for (const k of ['DATABASE_URL', 'FLY_REGION', 'SERVER_REGION', 'FLY_MACHINE_ID', 'MAX_ROOMS', 'LAN_MODE', 'SERVE_CLIENT']) delete process.env[k];
Object.assign(process.env, {
  PORT: String(port),
  SIM_WORKERS: String(WORKERS),
  ADMIN_USER_IDS: 'robotech',
  NEON_AUTH_URL: authUrl,
  NEON_AUTH_JWKS_URL: `${authUrl}/jwks`,
});
const { migrate } = await import('../server/db/migrate');
await migrate();
const TEAMS = Array.from({ length: 8 }, (_, i) => `team${i}`);
for (const u of ['robotech', 'op', 'ref', ...TEAMS]) {
  await db.query('insert into profiles (user_id, handle, username) values ($1, $1, $1)', [u]);
}
const otc = await import('../server/otc');
const act = (u: string, body: Record<string, unknown>): Promise<unknown> =>
  otc.otcActForTest({ userId: u, name: u, admin: u === 'robotech' }, body);

const made = (await act('robotech', { op: 'create', name: 'Regional de teste', type: 'regional-amistoso', season: '2026-27', operators: ['@op'] })) as OtcView;
const tid = made.tournament.id;
await act('op', { op: 'setRegistration', id: tid, open: true });
await act('op', { op: 'setReferees', id: tid, usernames: '@ref' });
await act('op', { op: 'options', id: tid, matchesPerTeam: 2 });
for (const [i, u] of TEAMS.entries()) {
  await act(u, { op: 'setTeam', number: 26900 + i, name: `Equipe ${i}` });
  await act(u, { op: 'register', id: tid });
  await act('op', { op: 'approve', id: tid, userId: u });
}
const matches = ((await act('op', { op: 'generate', id: tid })) as OtcView).tournament.matches;

await import('../server/index');
const { workerPerf, killWorkerForTest } = await import('../server/roomHost');
const http = `http://127.0.0.1:${port}`;
await until(() => fetch(`${http}/health`).then((r) => r.ok, () => false), Boolean, 30_000);
if (WORKERS) await until(() => workerPerf() ?? [], (w) => w.length === WORKERS && w.every((x) => x.ready), 60_000);

const token = (u: string): Promise<string> =>
  new SignJWT({ name: u, email_verified: true }).setProtectedHeader({ alg: 'EdDSA', kid: 'otcw' }).setSubject(u).setIssuedAt().setExpirationTime('2h').sign(privateKey);
// main numbers every account automatically (0905), so read the real number→account map
const teamRows = (await db.query<{ user_id: string; team_number: number }>(`select user_id, team_number from profiles where user_id = any($1)`, [TEAMS])).rows as { user_id: string; team_number: number }[];
const numToUser = new Map<number, string>(teamRows.map((r) => [r.team_number, r.user_id]));
const userToNum = new Map<string, number>(teamRows.map((r) => [r.user_id, r.team_number]));
const userOf = (n: number): string => numToUser.get(n)!;
const seatsOf = (m: OtcMatch): { user: string; side: Alliance }[] => [
  ...m.red.map((n) => ({ user: userOf(n), side: 'red' as const })),
  ...m.blue.map((n) => ({ user: userOf(n), side: 'blue' as const })),
];

if (arg('serve')) {
  const tokens: Record<string, string> = {};
  for (const u of ['op', 'ref', ...TEAMS]) tokens[u] = await token(u);
  const info = { http, ws: `ws://127.0.0.1:${port}`, tournament: tid, workers: WORKERS, tokens, matches: matches.map((m) => ({ id: m.id, code: m.code, seats: seatsOf(m) })) };
  writeFileSync(arg('out') ?? 'otcworker.json', JSON.stringify(info, null, 2));
  console.log(`${TAG} serving ${http}`);
  await new Promise(() => {});
}

// ---- the people ---------------------------------------------------------------------------

/** the referee's (or anybody's) button, through the real HTTP API */
async function press(u: string, op: string, match: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: any }> {
  const r = await fetch(`${http}/api/otc/act`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await token(u)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ op, id: tid, match, ...extra }),
  });
  return { status: r.status, body: await r.json() };
}
async function viewAs(u: string, path = ''): Promise<any> {
  return (await fetch(`${http}/api/otc/${tid}${path}`, { headers: { authorization: `Bearer ${await token(u)}` } })).json();
}
const liveOf = async (m: OtcMatch): Promise<OtcRoomState | undefined> => (await viewAs('ref', '/live'))[m.id];

class Driver {
  readonly log: ServerMsg[] = [];
  closed: number | null = null;
  robot = -1;
  gen = 0;
  tick = 0;
  sent = 0;
  first: { x: number; y: number } | null = null;
  moved = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private constructor(
    private readonly ws: WebSocket,
    readonly user: string,
  ) {
    ws.on('message', (d) => this.onMsg(JSON.parse(String(d)) as ServerMsg));
    ws.on('close', (c) => {
      this.closed = c;
      if (this.timer) clearInterval(this.timer);
    });
    ws.on('error', () => {});
  }
  static async join(code: string, user: string, alliance: Alliance): Promise<Driver> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const d = new Driver(ws, user);
    await new Promise<void>((ok, bad) => {
      ws.once('open', () => ok());
      ws.once('error', bad);
    });
    d.send({
      t: 'join',
      room: code,
      config: { kind: 'versus', game: 'biobuzz' },
      player: { name: user, teamName: user, teamNumber: 1, alliance, startIndex: 0, ready: false, spec: { ...DEFAULT_SPEC }, assists: { ...DEFAULT_ASSISTS } },
      caps: CLIENT_CAPS,
      authToken: await token(user),
    } as ClientMsg);
    return d;
  }
  send(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  of<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.log.filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
  }
  errors(): string {
    return this.of('error').map((m) => m.message).join(' | ');
  }
  private onMsg(m: ServerMsg): void {
    if (m.t !== 'snapshot') this.log.push(m);
    if (m.t === 'welcome') this.send({ t: 'physicsReady' });
    else if (m.t === 'matchStart') {
      this.robot = m.yourRobotId;
      this.gen = m.gen ?? 0;
      this.first = null;
      this.moved = 0;
      this.sent = 0;
      this.send({ t: 'viewReady', gen: this.gen });
    } else if (m.t === 'snapshot') {
      this.tick = m.serverTick;
      const r = m.w.robots.find((x) => x.id === this.robot);
      if (!r || m.w.match.phase === 'pre') return;
      this.first ??= { x: r.pos.x, y: r.pos.y };
      this.moved = Math.max(this.moved, Math.hypot(r.pos.x - this.first.x, r.pos.y - this.first.y));
    }
  }
  drive(): void {
    if (this.timer) return;
    const t0 = performance.now();
    this.timer = setInterval(() => {
      const a = ((performance.now() - t0) / 1000) * 0.9 + this.robot;
      this.sent = Math.max(this.sent + 1, this.tick + 1);
      const q = quantizeCommand({ driveX: Math.cos(a), driveY: Math.sin(a), rotate: 0.2, leftDrive: 1, rightDrive: Math.cos(a), intake: true, fire: false });
      this.send({ t: 'input', tick: this.sent, q, ack: this.tick, gen: this.gen });
    }, 16);
  }
  close(): void {
    this.ws.close(1000);
  }
  /** the network going away: no close frame */
  drop(): void {
    this.ws.terminate();
  }
}
const other = (a: Alliance): Alliance => (a === 'red' ? 'blue' : 'red');

// ---- match 1: seats, the referee, abort, a team that drops, and (--full) a result ------------
{
  const m = matches[0];
  const seats = seatsOf(m);
  check('no room yet: the referee is told nobody is in', JSON.stringify((await press('ref', 'start', m.id)).body).includes('Ninguém entrou'));

  const outsider = TEAMS.find((u) => !seats.some((s) => s.user === u))!;
  const stranger = await Driver.join(m.code, outsider, 'red');
  check('a team of another match is refused', (await until(() => stranger.errors(), Boolean, 5000)).includes('Só elas entram'), stranger.errors());
  stranger.close();

  // every team asks for the WRONG side, all four at once
  const ds = await Promise.all(seats.map((s) => Driver.join(m.code, s.user, other(s.side))));
  const st = await until(() => liveOf(m), (l) => l?.players.length === 4, 10_000);
  check('the four scheduled teams are seated', st?.players.length === 4, { st, errors: ds.map((d) => d.errors()) });
  check('the schedule decides the side', seats.every((s) => st?.players.some((p) => p.userId === s.user && p.alliance === s.side)), st);
  check('the referee sees a lobby', st?.phase === 'lobby', st);
  if (WORKERS) check('the room is on a worker', (workerPerf() ?? []).reduce((n, w) => n + w.rooms, 0) >= 1);

  ds[0].send({ t: 'start' });
  ds[0].send({ t: 'addBot' } as ClientMsg);
  await until(() => ds[0].errors(), (e) => e.includes('árbitro') && e.includes('bot'), 5000);
  check('a player cannot start the match or seat a bot', ds[0].errors().includes('árbitro') && ds[0].errors().includes('bot') && !ds[0].of('matchStart').length, ds[0].errors());
  check('a team cannot press the referee’s button', (await press(seats[0].user, 'start', m.id)).status !== 200 && !ds[0].of('matchStart').length);

  const start = await press('ref', 'start', m.id);
  check('referee START', start.status === 200, start);
  await until(() => ds.every((d) => d.of('matchStart').length === 1), Boolean, 8000);
  check('all four get the match', ds.every((d) => d.of('matchStart').length === 1) && new Set(ds.map((d) => d.robot)).size === 4);
  const again = await press('ref', 'start', m.id);
  check('a second START is refused, with the reason', again.status !== 200 && JSON.stringify(again.body).includes('andamento'), again);
  ds.forEach((d) => d.drive());
  await until(() => Math.min(...ds.map((d) => d.moved)), (x) => x > 3, 20_000);
  check('all four robots move', ds.every((d) => d.moved > 3), ds.map((d) => +d.moved.toFixed(1)));
  const mid = await until(() => liveOf(m), (l) => l?.phase === 'playing' && !!l.timeLeft, 4000);
  check('the referee sees it playing, with the clock', mid?.phase === 'playing' && (mid.timeLeft ?? 0) > 0, mid);

  // a team's computer dies and they come back on ANOTHER one: nothing saved, only the account
  const seat0 = ds[0].robot;
  ds[0].drop();
  await until(() => liveOf(m), (l) => l?.players.some((p) => p.userId === seats[0].user && !p.connected) ?? false, 5000);
  ds[0] = await Driver.join(m.code, seats[0].user, seats[0].side);
  await until(() => ds[0].of('matchStart').length, Boolean, 5000);
  check('back on another computer: same robot, told what match it is', ds[0].robot === seat0, { was: seat0, is: ds[0].robot, errors: ds[0].errors() });
  ds[0].drive();
  await until(() => ds[0].moved, (x) => x > 3, 8000);
  check('...and it drives', ds[0].moved > 3, ds[0].moved);

  check('referee ABORT', (await press('ref', 'abort', m.id)).status === 200);
  const back = await until(() => liveOf(m), (l) => l?.phase === 'lobby', 5000);
  check('back in the lobby, everybody still seated', back?.phase === 'lobby' && back.players.length === 4, back);
  check('nothing was filed', (await viewAs('ref')).tournament.matches[0].status === 'scheduled');

  // a team that is not there: the referee starts without it
  const gone = ds.pop()!;
  gone.close();
  await until(() => liveOf(m), (l) => l?.players.length === 3, 5000);
  check('START with a team missing', (await press('ref', 'start', m.id)).status === 200);
  await until(() => ds.every((d) => d.of('matchStart').length >= 2), Boolean, 8000);
  check('the three that are there play', ds.every((d) => d.of('matchStart').length >= 2));

  if (FULL) {
    ds.forEach((d) => d.drive());
    const done = await until(async () => (await viewAs('ref')).tournament.matches[0] as OtcMatch, (x) => x.status === 'review', 300_000);
    check('the finished match reaches the referee', done.status === 'review', { status: done.status, errors: ds.map((d) => d.errors()) });
    const missing = userToNum.get(gone.user)!;
    check('the absent team is a no-show', JSON.stringify(done).includes(String(missing)) && JSON.stringify((done as any).result?.noShow ?? (done as any).room?.noShow ?? []).includes(String(missing)), done);
    const conf = await press('ref', 'confirm', m.id);
    const after = (await viewAs('ref')).tournament.matches[0] as OtcMatch;
    check('the referee confirms it', conf.status === 200 && after.status !== 'review' && after.status !== 'scheduled', { conf: conf.body?.error, status: after.status });
    const stored = await db.query<{ n: number }>('select count(*)::int as n from matches');
    check('and the match is saved once', stored.rows[0].n === 1, stored.rows);
  } else {
    await press('ref', 'abort', m.id);
  }
  ds.forEach((d) => d.close());
}

// ---- two tournament matches at once, and a worker that dies under them -----------------------
{
  // two matches that share no team, so no account is asked to be in two rooms
  const free = matches.slice(1);
  const pair = free.flatMap((a, i) => free.slice(i + 1).map((b) => [a, b] as const)).find(([a, b]) => ![...a.red, ...a.blue].some((n) => [...b.red, ...b.blue].includes(n)));
  const two = pair ? [...pair] : [free[0]];
  const crews = await Promise.all(two.map((m) => Promise.all(seatsOf(m).map((s) => Driver.join(m.code, s.user, s.side)))));
  for (const m of two) await until(() => liveOf(m), (l) => l?.players.length === 4, 10_000);
  const went = await Promise.all(two.map((m) => press('ref', 'start', m.id)));
  check(`${two.length} tournament matches start together`, went.every((r) => r.status === 200), went.map((r) => r.body));
  if (WORKERS) {
    check('both on workers', (workerPerf() ?? []).reduce((n, w) => n + w.rooms, 0) >= two.length, workerPerf()?.map((w) => w.rooms));
    // the button pressed while the room is going down must never read as "done"
    const racing = press('ref', 'abort', two[0].id);
    for (let i = 0; i < WORKERS; i++) await killWorkerForTest(i);
    const r = await racing;
    check('a referee press on a dying room answers', typeof r.status === 'number');
    await until(() => crews.flat().every((d) => d.closed !== null), Boolean, 5000);
    check('the players are disconnected (1011), not left hanging', crews.flat().every((d) => d.closed === 1011), crews.flat().map((d) => d.closed));
    const late = await press('ref', 'start', two[0].id);
    check('START on a lost room is refused, with words', late.status !== 200 && JSON.stringify(late.body).includes('Ninguém entrou'), late);
    await until(() => workerPerf() ?? [], (w) => w.every((x) => x.ready), 60_000);
    const again = await Promise.all(seatsOf(two[0]).map((s) => Driver.join(two[0].code, s.user, s.side)));
    await until(() => liveOf(two[0]), (l) => l?.players.length === 4, 15_000);
    const re = await press('ref', 'start', two[0].id);
    check('the teams come back and the match is played again', re.status === 200, { re, errors: again.map((d) => d.errors()) });
    again.forEach((d) => d.close());
  }
  crews.flat().forEach((d) => d.close());
}

console.log(`otcworkertest ${TAG}: ${checks - failures}/${checks} passed${FULL ? ' (full match)' : ''}`);
process.exit(failures ? 1 : 0);
