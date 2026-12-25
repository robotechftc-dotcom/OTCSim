/**
 * PROBE (not a test): what a BIOBUZZ 3D FULL client pays per second of play, and how far its
 * corrections move the driver's own robot, for a snapshot rate and a save rule.
 *
 * W is a 2v2 room played by bots. C restates `GameController.stepServer` + `reconcile` (world
 * tier): it runs `lead` ticks ahead, predicts remotes on the command of the last snapshot, skips a
 * snapshot that agrees, and otherwise rewinds onto it (through `round3`) and replays.
 *
 *   npx tsx scripts/zz-net-rate.ts [seconds] [seed] [short]
 *
 * Measured when written (seeds 5, 11, 23, lead 8): 30 Hz 406-462 ms of CPU per second of play, 14-15
 * replays/s, every one with a save; 60 Hz with saves every other tick 568-657 ms, 27-32 replays/s,
 * 70-79% with no save. Saving every tick instead fixes the captures and costs more CPU still.
 */
import { round3 } from '../server/wire';
import { initPhysics } from '../src/sim/physicsEngine';
import { initPhysics3d } from '../src/games/biobuzz/sim3d/engine';
import { disposeEngineFor, rewindEngineTo, saveEngineState } from '../src/games/biobuzz/sim3d/engineImpl';
import { step3d } from '../src/games/biobuzz/sim3d/step3d';
import { cmdsAgree, digestsAgree, worldDigest, type WorldDigest } from '../src/net/worldDigest';
import { restoreWireClocks } from '../src/net/wireClocks';
import { localizeCommand } from '../src/net/protocol';
import { createBiobuzzWorld } from '../src/games/biobuzz/spawn';
import { BIOBUZZ_BOT, bbBotBuildByKey } from '../src/games/biobuzz/ai';
import { setup } from './smoke-biobuzz/harness';
import { savesTick, waitsForSave } from '../src/net/rollbackPace';
import { SIM_DT } from '../src/config';
import type { RobotCommand, World } from '../src/types';

await initPhysics();
await initPhysics3d();
const SECS = Number(process.argv[2] ?? 30);
const SEED = Number(process.argv[3] ?? 5);
const TICKS = SECS * 60;
const spec = bbBotBuildByKey('pollinator');
const make = (): World => {
  const w = createBiobuzzWorld('match', SEED, [setup(0, 'blue', spec, 0), setup(1, 'red', spec, 1), setup(2, 'blue', spec, 1), setup(3, 'red', spec, 0)], undefined, '3d');
  w.match.phase = 'teleop';
  w.match.phaseTimeLeft = 1000;
  return w;
};
const W = make();
const bots = [0, 1, 2, 3].map((i) => BIOBUZZ_BOT.create(W, i, 'hard', 7 + i));
const cmds: Map<number, RobotCommand>[] = [];
const wires: string[] = [];
for (let t = 0; t < TICKS; t++) {
  const m = new Map(bots.map((b, i) => [i, localizeCommand(b.step(W))] as const));
  cmds[W.tick + 1] = m;
  step3d(W, SIM_DT, m);
  wires[W.tick] = JSON.stringify(W, round3);
}
disposeEngineFor(W);

const pct = (a: number[], p: number): number => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0;
const truth = wires.map((x) => JSON.parse(x) as World);
/** `pace`: use the live client's rule (`src/net/rollbackPace.ts`) instead of `saveStep` */
function run(name: string, every: number, saveStep: number, resync: number, lead: number, pace = false): void {
  let C = JSON.parse(wires[30]) as World;
  let last = 30, since = 0, remote = cmds[30], prev = cmds[30], noSave = 0, rew = 0, snaps = 0, captures = 0;
  const saved = new Set<number>();
  const dig = new Map<number, WorldDigest>();
  const ms: number[] = [], corr: number[] = [], rem: number[] = [], air: number[] = [];
  const drawn = (): void => {
    const T = truth[C.tick];
    for (let i = 1; i < 4; i++) rem.push(Math.hypot(C.robots[i].pos.x - T.robots[i].pos.x, C.robots[i].pos.y - T.robots[i].pos.y));
    T.balls.forEach((b, i) => { if (b.state.kind === 'flight') air.push(Math.hypot(C.balls[i].pos.x - b.pos.x, C.balls[i].pos.y - b.pos.y)); });
  };
  const one = (): void => {
    const m = new Map(remote);
    m.set(0, cmds[C.tick + 1].get(0)!);
    step3d(C, SIM_DT, m);
    dig.set(C.tick, worldDigest(C));
    if (pace ? savesTick(C.tick, 4) : (C.tick - last) % saveStep === 0) { saveEngineState(C, last + 1); saved.add(C.tick); }
  };
  let watch = 0; // time spent measuring, not playing
  const t0 = performance.now();
  for (let S = 32; S + lead < TICKS; S += every) {
    while (C.tick < S + lead) { one(); const m0 = performance.now(); drawn(); watch += performance.now() - m0; }
    snaps++;
    if (pace && waitsForSave(S, last, 4)) continue;
    const snap = JSON.parse(wires[S]) as World;
    restoreWireClocks(snap);
    prev = remote; remote = cmds[S];
    const a = performance.now();
    let ok = ++since < resync;
    const mine = dig.get(S);
    if (ok) ok = !!mine && [1, 2, 3].every((i) => cmdsAgree(remote.get(i), prev.get(i))) && digestsAgree(mine, worldDigest(snap));
    if (ok) { last = S; ms.push(performance.now() - a); continue; }
    since = 0; rew++;
    if (!saved.has(S)) noSave++;
    saved.clear();
    const p = C.robots[0], pi = p.lastIntakeAt;
    if (!rewindEngineTo(C, snap)) throw new Error('refused');
    C = snap; last = S; dig.clear();
    while (C.tick < S + lead) one();
    ms.push(performance.now() - a);
    corr.push(Math.hypot(p.pos.x - C.robots[0].pos.x, p.pos.y - C.robots[0].pos.y));
    if (Math.abs(pi - C.robots[0].lastIntakeAt) > 1e-6) captures++;
  }
  const total = performance.now() - t0 - watch;
  disposeEngineFor(C);
  console.log(`${name.padEnd(30)} lead ${lead}: ${(total / SECS).toFixed(0).padStart(4)} ms CPU/s | reconcile p50 ${pct(ms, 0.5).toFixed(1)} p95 ${pct(ms, 0.95).toFixed(1)} ms | ${(rew / SECS).toFixed(1)} replays/s of ${(snaps / SECS).toFixed(0)}, ${((100 * noSave) / Math.max(1, rew)).toFixed(0)}% no save | correction p95 ${pct(corr, 0.95).toFixed(2)} max ${Math.max(...corr).toFixed(2)} in, >0.25in ${corr.filter((c) => c > 0.25).length}, captures undone ${captures} | off the room p95: other robots ${pct(rem, 0.95).toFixed(2)}, shots ${pct(air, 0.95).toFixed(2)} in`);
}
for (const lead of [4, 8]) {
  run('30 Hz, save every 2nd tick', 2, 2, 6, lead);
  run('30 Hz, the live client', 2, 0, 6, lead, true);
  if (process.argv[4] === 'short') continue;
  run('60 Hz, save every 2nd tick', 1, 2, 6, lead);
  run('60 Hz, save every tick', 1, 1, 6, lead);
  run('60 Hz, every tick, resync 12', 1, 1, 12, lead);
}
