/**
 * Plays whole BIOBUZZ matches with the simulator's own AI drivers and saves the worlds worth a
 * picture: a robot with several POLLEN in the air on their way to the HIVE, and a HIVE tipping.
 * The art is then a photograph of the simulator, never a pose made by hand.
 *
 *   npx tsx scripts/hero-art/moments.ts <seed> <out-dir>
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { initPhysics } from '../../src/sim/physicsEngine';
import { initPhysics3d } from '../../src/games/biobuzz/sim3d/engine';
import { BIOBUZZ_SIM } from '../../src/games/biobuzz/sim';
import { bbBotBuildByKey } from '../../src/games/biobuzz/ai';
import { startMatch } from '../../src/sim/match';
import { SIM_DT } from '../../src/config';
import { DEFAULT_ASSISTS } from '../../src/sim/spawn';
import type { Alliance, RobotCommand, World } from '../../src/types';

const seed = Number(process.argv[2] ?? 7001);
const out = process.argv[3] ?? 'scratch/moments';
mkdirSync(out, { recursive: true });
await initPhysics();
await initPhysics3d();
const drv = BIOBUZZ_SIM.bot!;
const seats = ([['blue', 0], ['blue', 1], ['red', 0], ['red', 1]] as [Alliance, number][]).map(([alliance, startIndex], id) => ({ id, alliance, startIndex }));
const world: World = BIOBUZZ_SIM.createWorld(
  'match',
  seed,
  seats.map((s) => ({
    ...s,
    spec: { ...(drv.build ? drv.build({ seed, robotId: s.id, tier: 'hard', alliance: s.alliance }) : bbBotBuildByKey('default', 'hard')), teamNumber: 0, teamName: '' },
    assists: { ...DEFAULT_ASSISTS },
  })),
  undefined,
  '3d',
);
startMatch(world);
const bots = seats.map((s) => drv.create(world, s.id, 'hard', (seed ^ ((s.id + 1) * 0x9e3779b1)) >>> 0));
const cmds = new Map<number, RobotCommand>();
/** each flying ball's path so far, so the picture can draw where it really came from */
const trail = new Map<number, [number, number, number][]>();
const shooter = new Map<number, number>();
let best = 0;
let last = -999;
let saved = 0;
for (let t = 0; t < 60 * 100; t++) {
  seats.forEach((s, i) => cmds.set(s.id, bots[i].step(world)));
  BIOBUZZ_SIM.step(world, SIM_DT, cmds);
  let flying = 0;
  const by = new Map<number, number>();
  for (const b of world.balls) {
    if (b.state.kind !== 'flight') {
      trail.delete(b.id);
      shooter.delete(b.id);
      continue;
    }
    let p = trail.get(b.id);
    if (!p) {
      trail.set(b.id, (p = []));
      const r = [...world.robots].sort((a, c) => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) - Math.hypot(c.pos.x - b.pos.x, c.pos.y - b.pos.y))[0];
      if (Math.hypot(r.pos.x - b.pos.x, r.pos.y - b.pos.y) < 14) shooter.set(b.id, r.id);
    }
    p.push([b.pos.x, b.pos.y, b.z]);
    const s = shooter.get(b.id);
    if (s !== undefined && p.length > 2) {
      flying++;
      by.set(s, (by.get(s) ?? 0) + 1);
    }
  }
  const [sid, n] = [...by].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const tipping = (['red', 'blue'] as Alliance[]).find((a) => {
    const h = world.biobuzz!.hives[a];
    return h.tipping > 0 && Math.abs(h.angle ?? 1) < 0.2;
  });
  if ((n >= 3 || tipping) && t - last > 20) {
    last = t;
    best = Math.max(best, n);
    const r = world.robots[sid];
    const name = `${seed}-${t}`;
    writeFileSync(`${out}/${name}.json`, JSON.stringify({ world, trails: [...trail].filter(([id]) => shooter.has(id)).map(([, p]) => p) }));
    console.log(name, `air=${flying}`, tipping ? `TIP ${tipping}` : `robot=${sid} ${r.alliance} (${r.pos.x.toFixed(0)},${r.pos.y.toFixed(0)}) n=${n} ${r.spec.bbMech?.launcher.kind}`, 'up', world.biobuzz!.hives.red.up, world.biobuzz!.hives.blue.up);
    if (++saved > 60) break;
  }
}
console.log('best', best);
