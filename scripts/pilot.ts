/**
 * PILOT — one headless DRIVER for one robot in a REAL room on a REAL game server.
 *
 * Built for the "4 agents, one per robot" test rule (owner, 2026-12-18): each agent runs one
 * pilot with its own controller and reads its own log. It speaks the real wire protocol
 * (`src/net/protocol.ts`, the same messages `scripts/loadtest.ts` and the browser send), so
 * what it sees is what a player sees.
 *
 *   npx tsx scripts/pilot.ts --room ABCDEF --name Agente1 --alliance blue --start 0 \
 *       --controller scratch/agente1.mjs --secs 170 [--host] [--players 4] \
 *       [--server ws://localhost:8787] [--log scratch/agente1.log]
 *
 * PILOT_TOKEN  (environment) the account's JWT, for a room that seats accounts: a tournament match
 *              (`scripts/otcworkertest.ts --serve`), where the referee starts and --host does nothing.
 *
 * --host       creates the room (first joiner) and sends START once `--players` drivers are
 *              in and ready. Exactly one pilot passes it.
 *
 * THE CONTROLLER is an ES module whose default export is called every 60 Hz tick with a plain
 * state object and returns the command for this tick:
 *
 *   export default function (s) {
 *     // s.t (s since match start), s.phase ('auto'|'transition'|'teleop'|'post'|…), s.timeLeft,
 *     // s.me {id, alliance, pos{x,y}, heading (rad), vel, hopper[]}, s.robots[] (everyone),
 *     // s.balls[] {id, color, kind, pos, z}, s.score {red, blue}, s.fouls, s.memo ({} you own)
 *     return { move: { x: 1, y: 0 }, rotate: 0, intake: true, fire: false };
 *   }
 *
 * `move` is a FIELD-FRAME direction (inches axes: +x toward blue's half, +y up), magnitude 0–1;
 * the pilot turns it into the robot-frame stick, so a controller never thinks about heading.
 * Helpers on `s`: `s.toward(p, speed=1)` → a `move` aiming at point p; `s.dist(a, b)`.
 *
 * THE LOG (`--log`, JSON lines): every new world EVENT the server reports (fouls, warnings,
 * cards, tips…), a state line every second, and the final result. Fouls are the server's.
 */
import { WebSocket } from 'ws';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  quantizeCommand,
  applyBallDelta,
  unslimWorld,
  CLIENT_CAPS,
  type ClientMsg,
  type ServerMsg,
  type LobbyPlayer,
} from '../src/net/protocol';
import { DEFAULT_SPEC, DEFAULT_ASSISTS, type RobotSetup } from '../src/sim/spawn';
import { BB_DEFAULT_SPEC } from '../src/games/biobuzz/coerce';
import type { Artifact, RobotCommand, RobotSpec, Vec2, World } from '../src/types';

const args = process.argv.slice(2);
const opt = (k: string, d?: string): string | undefined => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const flag = (k: string): boolean => args.includes(`--${k}`);

const ROOM = (opt('room') ?? '').toUpperCase();
const NAME = opt('name', 'Piloto')!;
const ALLIANCE = (opt('alliance', 'blue') as 'red' | 'blue');
const START = Number(opt('start', '0'));
const SECS = Number(opt('secs', '170'));
const HOST = flag('host');
const PLAYERS = Number(opt('players', '4'));
const SERVER = opt('server', 'ws://localhost:8787')!;
const LOG = opt('log', `scratch/${NAME}.log`)!;
const CTRL = opt('controller');
if (!ROOM || !CTRL) {
  console.error('need --room and --controller');
  process.exit(2);
}

writeFileSync(LOG, '');
const log = (o: Record<string, unknown>): void => {
  const line = JSON.stringify({ at: +(performance.now() / 1000).toFixed(2), ...o });
  appendFileSync(LOG, line + '\n');
  console.log(line);
};

type Ctrl = (s: Record<string, unknown>) => { move?: Vec2; rotate?: number; intake?: boolean; fire?: boolean } | null | undefined;
const controller: Ctrl = (await import(pathToFileURL(resolve(CTRL)).href)).default;

const player: Omit<LobbyPlayer, 'clientId'> = {
  name: NAME,
  teamName: NAME,
  teamNumber: 0,
  alliance: ALLIANCE,
  startIndex: START,
  ready: false,
  spec: { ...DEFAULT_SPEC, ...BB_DEFAULT_SPEC, name: NAME },
  // robot-centric: the pilot does the field→robot transform itself
  assists: { ...DEFAULT_ASSISTS, fieldCentric: false, aimAssist: true, autoIntake: false, autoFire: false },
} as Omit<LobbyPlayer, 'clientId'>;

let ws: WebSocket;
let clientId = '';
let isHost = false;
let started = false;
let inMatch = false;
let gen = 0;
let myId = -1;
let serverTick = 0;
let sendTick = 0;
let world: World | null = null;
let matchT0 = 0;
let seenEvents = 0;
const specs = new Map<number, RobotSpec>();
const base = new Map<number, Artifact>();
const memo: Record<string, unknown> = {};

const send = (m: ClientMsg): void => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
};

function state(w: World): Record<string, unknown> {
  const me = w.robots.find((r) => r.id === myId);
  return {
    t: (performance.now() - matchT0) / 1000,
    phase: w.match.phase,
    timeLeft: w.match.phaseTimeLeft,
    me: me && { id: me.id, alliance: me.alliance, pos: me.pos, heading: me.heading, vel: me.vel, hopper: me.hopper },
    robots: w.robots.map((r) => ({ id: r.id, alliance: r.alliance, pos: r.pos, heading: r.heading, vel: r.vel, hopper: r.hopper?.length ?? 0 })),
    balls: w.balls.map((b) => ({ id: b.id, color: b.color, kind: b.state.kind, pos: b.pos, z: b.z })),
    score: { red: w.match.scores.red.total, blue: w.match.scores.blue.total },
    foulPoints: { red: w.match.scores.red.foulPoints, blue: w.match.scores.blue.foulPoints },
    fouls: w.match.fouls,
    memo,
    toward: (p: Vec2, speed = 1): Vec2 => {
      if (!me) return { x: 0, y: 0 };
      const dx = p.x - me.pos.x;
      const dy = p.y - me.pos.y;
      const d = Math.hypot(dx, dy) || 1;
      return { x: (dx / d) * speed, y: (dy / d) * speed };
    },
    dist: (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function command(w: World): RobotCommand {
  const me = w.robots.find((r) => r.id === myId);
  let out: ReturnType<Ctrl> = null;
  try {
    out = controller(state(w));
  } catch (e) {
    log({ type: 'controllerError', error: String(e) });
  }
  const mv = out?.move ?? { x: 0, y: 0 };
  const h = me?.heading ?? 0;
  // field → robot frame: driveIntent reads {x: driveY, y: −driveX} rotated by heading
  const lx = mv.x * Math.cos(-h) - mv.y * Math.sin(-h);
  const ly = mv.x * Math.sin(-h) + mv.y * Math.cos(-h);
  const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
  const fwd = clamp(lx);
  return {
    driveX: clamp(-ly),
    driveY: fwd,
    rotate: clamp(out?.rotate ?? 0),
    leftDrive: clamp(fwd - (out?.rotate ?? 0)),
    rightDrive: clamp(fwd + (out?.rotate ?? 0)),
    intake: !!out?.intake,
    fire: !!out?.fire,
  } as RobotCommand;
}

function onMessage(data: Buffer): void {
  let m: ServerMsg;
  try {
    m = JSON.parse(data.toString()) as ServerMsg;
  } catch {
    return;
  }
  switch (m.t) {
    case 'welcome':
      clientId = m.clientId;
      send({ t: 'physicsReady' } as ClientMsg);
      send({ t: 'update', patch: { ready: true } } as ClientMsg);
      log({ type: 'joined', room: ROOM, clientId });
      break;
    case 'roster': {
      isHost = m.hostId === clientId;
      const ps = (m as unknown as { players: { name: string; ready: boolean; alliance: string }[] }).players ?? [];
      log({ type: 'roster', players: ps.map((p) => `${p.name}:${p.alliance}${p.ready ? ':pronto' : ''}`) });
      if (HOST && isHost && !started && ps.length >= PLAYERS && ps.every((p) => p.ready)) {
        started = true;
        setTimeout(() => send({ t: 'start' }), 500);
        log({ type: 'start-sent' });
      }
      break;
    }
    case 'error':
      log({ type: 'error', message: m.message });
      break;
    case 'matchStart':
      inMatch = true;
      gen = m.gen ?? 0;
      myId = m.yourRobotId;
      matchT0 = performance.now();
      specs.clear();
      for (const s of m.setups as RobotSetup[]) specs.set(s.id, s.spec);
      base.clear();
      world = null;
      seenEvents = 0;
      send({ t: 'viewReady', gen } as ClientMsg);
      log({ type: 'matchStart', myId, setups: (m.setups as RobotSetup[]).map((s) => ({ id: s.id, alliance: s.alliance, name: s.spec.name })) });
      break;
    case 'snapshot': {
      serverTick = m.serverTick;
      if (sendTick < serverTick) sendTick = serverTick;
      const balls = applyBallDelta(base, m.balls);
      world = unslimWorld(m.w, balls, (id) => specs.get(id) ?? DEFAULT_SPEC);
      const ev = world.events ?? [];
      if (ev.length < seenEvents) seenEvents = 0;
      for (const e of ev.slice(seenEvents)) log({ type: 'event', text: e, phase: world.match.phase, timeLeft: +world.match.phaseTimeLeft.toFixed(1) });
      seenEvents = ev.length;
      break;
    }
    case 'matchResult':
      inMatch = false;
      log({ type: 'matchResult', result: m });
      break;
    default:
      break;
  }
}

ws = new WebSocket(SERVER, { perMessageDeflate: true });
ws.on('open', () => {
  send({
    t: 'join',
    room: ROOM,
    player,
    config: { kind: 'versus', game: 'biobuzz' },
    caps: CLIENT_CAPS,
    ...(process.env.PILOT_TOKEN ? { authToken: process.env.PILOT_TOKEN } : {}),
  } as ClientMsg);
});
ws.on('message', (d: Buffer) => onMessage(d));
ws.on('close', () => log({ type: 'closed' }));
ws.on('error', (e: Error) => log({ type: 'wsError', error: e.message }));

let lastState = 0;
const t0 = performance.now();
const iv = setInterval(() => {
  if ((performance.now() - t0) / 1000 > SECS) {
    if (world) log({ type: 'final', phase: world.match.phase, score: { red: world.match.scores.red, blue: world.match.scores.blue }, fouls: world.match.fouls, cards: world.match.cards ?? null });
    clearInterval(iv);
    ws.close();
    setTimeout(() => process.exit(0), 300);
    return;
  }
  if (!inMatch || !world || myId < 0) return;
  const cmd = command(world);
  sendTick++;
  send({ t: 'input', tick: sendTick, q: quantizeCommand(cmd), ack: serverTick, gen } as ClientMsg);
  const now = performance.now();
  if (now - lastState > 1000) {
    lastState = now;
    const me = world.robots.find((r) => r.id === myId);
    log({
      type: 'state',
      phase: world.match.phase,
      timeLeft: +world.match.phaseTimeLeft.toFixed(1),
      me: me && { x: +me.pos.x.toFixed(1), y: +me.pos.y.toFixed(1), hopper: me.hopper.length },
      score: { red: world.match.scores.red.total, blue: world.match.scores.blue.total },
      fouls: world.match.fouls,
    });
  }
}, 1000 / 60);
