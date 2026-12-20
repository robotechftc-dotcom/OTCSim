import type {
  IntakeMount,
  MountPos,
  ScoreMode,
  ShooterMount,
  RobotSpec,
} from '../types';

/**
 * MECHANISM MOUNTS — which chassis edge(s) the intake rollers ride on and where the launcher
 * sits. Shared: the intake mount decides the collision FOOTPRINT (`src/sim/field.ts`,
 * `footprintExtents`), and BIOBUZZ rides these same two `RobotSpec` fields.
 *
 * This is a LEAF module (it imports only `types`) on purpose: `specDefaults.ts` reads it at
 * module-eval time, inside the `spawn.ts` import cycle.
 *
 * Robot frame throughout: +x = forward, +y = the robot's LEFT, heading 0 = +x, CCW positive.
 *
 * MIGRATION: the mounts replace the old `intakeSide`/`shooterRear` booleans. `coerceSpec` is the
 * single chokepoint that resolves the new field (falling back to the legacy flag) and then keeps
 * the legacy flag MIRRORED, so a spec round-tripped through an older peer/server — which drops
 * fields it doesn't know — comes back as the nearest legal mount instead of silently resetting.
 * Every read site goes through `intakeMountOf`/`shooterMountOf`, never the raw fields.
 */

/** launcher archetypes (see `RobotSpec.scoreMode`) */
export const SCORE_MODES = ['turret', 'twinturret', 'drum', 'dumper'] as const;

export const INTAKE_MOUNTS = ['front', 'back', 'side', 'frontback'] as const;
/** TURRETLESS firing edges. A drum/catapult launches along a LINE spanning one side, so a
 * corner or the centre is not a thing it can be built as — `coerceSpec` folds those away. */
export const SHOOTER_MOUNTS = ['front', 'back', 'left', 'right'] as const;
/** TURRET positions. A turret aims itself, so every point on the chassis is buildable —
 * including the middle, which is where most robots actually put one.
 * ORDER IS THE 3x3 CHASSIS MAP the builder renders (front row, middle row, back row), so the
 * picker reads as a top-down diagram of the robot rather than a list. */
export const TURRET_POSITIONS = [
  'frontleft', 'front', 'frontright',
  'left', 'center', 'right',
  'backleft', 'back', 'backright',
] as const;
export const DEFAULT_INTAKE_MOUNT: IntakeMount = 'front';
/** default FIRING EDGE for a turretless launcher */
export const DEFAULT_SHOOTER_MOUNT: ShooterMount = 'front';
/** default TURRET position. CENTRE, because that is where a turret was hard-drawn and
 * hard-launched from before the mount became a position — so an existing turret build keeps
 * shooting from exactly where it always did rather than silently jumping to the front edge. */
export const DEFAULT_TURRET_POS: ShooterMount = 'center';

/** which chassis edge a mechanism sits on, in the robot frame */
export type MountEdge = 'front' | 'back' | 'left' | 'right';

const EDGES: readonly string[] = ['front', 'back', 'left', 'right'];
/** is this position one of the four EDGES (as opposed to a corner or the centre)? */
export function isEdgePos(pos: string): pos is MountEdge {
  return EDGES.includes(pos);
}

/** the resolved intake mount: the explicit field when legal, else the migrated legacy
 * `intakeSide` flag, else the default. Pure — safe on an un-coerced (raw) spec. */
export function intakeMountOf(spec: Pick<RobotSpec, 'intakeMount' | 'intakeSide'>): IntakeMount {
  const m = spec.intakeMount;
  if (m && (INTAKE_MOUNTS as readonly string[]).includes(m)) return m;
  return spec.intakeSide ? 'side' : DEFAULT_INTAKE_MOUNT;
}

/** the resolved shooter mount (same contract as `intakeMountOf`, migrating `shooterRear`).
 * Accepts any position — a TURRET may sit anywhere. `coerceSpec` is what narrows a turretless
 * launcher back to an edge; this resolver stays permissive so a raw/older spec still reads. */
export function shooterMountOf(spec: Pick<RobotSpec, 'shooterMount' | 'shooterRear'>): ShooterMount {
  const m = spec.shooterMount;
  if (m && (TURRET_POSITIONS as readonly string[]).includes(m)) return m;
  return spec.shooterRear ? 'back' : DEFAULT_SHOOTER_MOUNT;
}

/** the TURRETLESS firing edge — `shooterMountOf` narrowed to a side. A corner falls to the
 * end it shares (a launch line spans a side, and the ends are the ones that matter for a
 * drum/catapult); the centre falls to the front. */
export function shooterEdgeOf(spec: Pick<RobotSpec, 'shooterMount' | 'shooterRear'>): MountEdge {
  const m = shooterMountOf(spec);
  if (isEdgePos(m)) return m;
  if (m === 'frontleft' || m === 'frontright') return 'front';
  if (m === 'backleft' || m === 'backright') return 'back';
  return 'front'; // center
}

/** the chassis edges an intake mount puts rollers on (order is stable: ends before flanks). */
export function intakeMountEdges(mount: IntakeMount): MountEdge[] {
  switch (mount) {
    case 'front':
      return ['front'];
    case 'back':
      return ['back'];
    case 'frontback':
      return ['front', 'back'];
    case 'side':
      return ['left', 'right'];
  }
}

/**
 * Put a local frame on one intake MOUTH: origin at the mouth's INNER edge, +x pointing
 * OUTWARD, +y along the edge.
 *
 * Both renderers (the canvas sprite and the builder's SVG preview) draw the intake through
 * this, so each of them authors ONE mouth in ONE orientation instead of four sign-juggling
 * branches, and neither can drift off the capture rect the sim grabs with.
 *
 * `rail` is where the CHASSIS EDGE falls in that frame — the mouth bites a couple of inches
 * back inside the frame (that is what lets it catch a Particle before the frame plows it),
 * so anything drawn across the full depth would be drawn over the chassis.
 */
export function intakeMouthFrame(
  m: { edge: MountEdge; x0: number; x1: number; y0: number; y1: number },
  hl: number,
  hw: number,
): { ox: number; oy: number; rot: number; depth: number; half: number; rail: number } {
  const end = isEndEdge(m.edge);
  const depth = end ? m.x1 - m.x0 : m.y1 - m.y0;
  const half = (end ? m.y1 - m.y0 : m.x1 - m.x0) / 2;
  switch (m.edge) {
    case 'front':
      return { ox: m.x0, oy: 0, rot: 0, depth, half, rail: hl - m.x0 };
    case 'back':
      return { ox: m.x1, oy: 0, rot: Math.PI, depth, half, rail: m.x1 + hl };
    case 'left':
      return { ox: 0, oy: m.y0, rot: Math.PI / 2, depth, half, rail: hw - m.y0 };
    default: // right
      return { ox: 0, oy: m.y1, rot: -Math.PI / 2, depth, half, rail: m.y1 + hw };
  }
}

/** the robot-local angle (radians) a mechanism on `edge` points OUTWARD along: the direction a
 * launcher on that edge fires, and the outward normal of that edge's intake mouth. */
export const EDGE_ANGLE: Record<MountEdge, number> = {
  front: 0,
  back: Math.PI,
  left: Math.PI / 2,
  right: -Math.PI / 2,
};

/** the robot-local OUTWARD UNIT NORMAL of each edge, as exact integer components (the
 * `EDGE_ANGLE` direction, without a trig round-trip that would leave a ~1e-17 residue on the
 * ±π/2 flanks). `perp` is its left-hand perpendicular = the direction a launch line spreads
 * across that edge. */
export const EDGE_DIR: Record<MountEdge, { x: number; y: number }> = {
  front: { x: 1, y: 0 },
  back: { x: -1, y: 0 },
  left: { x: 0, y: 1 },
  right: { x: 0, y: -1 },
};
export const EDGE_PERP: Record<MountEdge, { x: number; y: number }> = {
  front: { x: 0, y: 1 },
  back: { x: 0, y: -1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** true when the edge is an END (front/back — spans the chassis WIDTH) rather than a FLANK
 * (left/right — spans the chassis LENGTH). Callers use it to pick which half-extent is the
 * edge's stand-off distance and which is its span. */
export function isEndEdge(edge: MountEdge): boolean {
  return edge === 'front' || edge === 'back';
}

/** the mounting geometry of `edge` on `spec`: `dist` = how far the edge is from the robot
 * center along its outward normal, `span` = the edge's half-length across that normal. */
export function edgeGeom(spec: RobotSpec, edge: MountEdge): { dist: number; span: number } {
  const hl = spec.length / 2;
  const hw = spec.width / 2;
  return isEndEdge(edge) ? { dist: hl, span: hw } : { dist: hw, span: hl };
}

/** the ROBOT-LOCAL point a mechanism at `pos` sits at (+x forward, +y left). Edges are the
 * mid-point of that side, corners the actual corner, centre the origin. This is the ONE
 * source for "where is it bolted" — the launch origin, the claw pivot and both renderers all
 * read it, so a mount can never be drawn somewhere it doesn't act from. */
export function mountOrigin(spec: RobotSpec, pos: MountPos): { x: number; y: number } {
  const hl = spec.length / 2;
  const hw = spec.width / 2;
  switch (pos) {
    case 'center': return { x: 0, y: 0 };
    case 'front': return { x: hl, y: 0 };
    case 'back': return { x: -hl, y: 0 };
    case 'left': return { x: 0, y: hw };
    case 'right': return { x: 0, y: -hw };
    case 'frontleft': return { x: hl, y: hw };
    case 'frontright': return { x: hl, y: -hw };
    case 'backleft': return { x: -hl, y: hw };
    case 'backright': return { x: -hl, y: -hw };
    default: return { x: 0, y: 0 }; // unreachable for a coerced spec; JSON safety
  }
}

const Q = Math.PI / 4;
/** the robot-local angle a mechanism at `pos` points OUTWARD along. Corners point along the
 * DIAGONAL at a flat 45°, not at the true corner normal of a non-square chassis: the arm is a
 * physical linkage bolted at an angle, not something that re-aims itself with the frame, and a
 * fixed 45° keeps the four corners exact mirror images of each other. `center` has no outward
 * direction — it reports forward, and only a turret (which aims itself) can be mounted there. */
export const MOUNT_ANGLE: Record<MountPos, number> = {
  front: 0,
  back: Math.PI,
  left: Math.PI / 2,
  right: -Math.PI / 2,
  frontleft: Q,
  frontright: -Q,
  backleft: Math.PI - Q,
  backright: -(Math.PI - Q),
  center: 0,
};

const S = Math.SQRT1_2; // exact-enough diagonal unit component; a CONSTANT, not a trig call
/** the robot-local outward UNIT vector for each position — `MOUNT_ANGLE` without a trig
 * round-trip, so the axis-aligned ones stay exactly integer (see `EDGE_DIR`). */
export const MOUNT_DIR: Record<MountPos, { x: number; y: number }> = {
  front: { x: 1, y: 0 },
  back: { x: -1, y: 0 },
  left: { x: 0, y: 1 },
  right: { x: 0, y: -1 },
  frontleft: { x: S, y: S },
  frontright: { x: S, y: -S },
  backleft: { x: -S, y: S },
  backright: { x: -S, y: -S },
  center: { x: 1, y: 0 },
};

/** The turret ring's radius, scaled to the chassis. Shared by the sim's inboard pull
 * (`turretLocal`) and BOTH renderers, which used to disagree — the in-game sprite drew ~4.4"
 * while the builder preview drew `min(w,len) * 0.2`. 0.24 capped at 3.8 lands between the two,
 * because at 0.28 the ring covered more than half the width of a mid-size chassis and swamped
 * the drawing it is supposed to annotate. */
export function turretRadius(spec: RobotSpec): number {
  return Math.min(3.8, Math.min(spec.length, spec.width) * 0.24);
}

/**
 * The turret's CENTRE OF ROTATION in the robot frame — the ONE point the sim launches from
 * and both renderers draw at, so the sprite can never sit somewhere the Particle doesn't
 * actually leave from.
 *
 * An EDGE or CORNER mount is pulled INBOARD by the ring radius: a turret bolted "at the back"
 * has its ring a few inches inside the rear rail, not hanging off it. `center` is dead centre.
 * (Contrast the CATALYST, whose mouth stays exactly ON the frame line — that is where its
 * reach is measured from, so pulling it inboard would quietly shorten every claw.)
 */
export function turretLocal(spec: RobotSpec): { x: number; y: number } {
  const pos = shooterMountOf(spec);
  if (pos === 'center') return { x: 0, y: 0 };
  const o = mountOrigin(spec, pos);
  const d = MOUNT_DIR[pos];
  const r = turretRadius(spec);
  // Pull inboard by the ring radius on EACH AXIS the mount touches, NOT by r along the mount
  // direction. At a CORNER the direction is diagonal, so moving r along it clears each rail by
  // only r/sqrt2 and leaves the ring hanging ~0.29r past both — visibly off the chassis.
  // `sign` makes an edge mount degenerate to the same single-axis pull it always had.
  return { x: o.x - Math.sign(d.x) * r, y: o.y - Math.sign(d.y) * r };
}

/** is this archetype TURRETED (top-mounted, aims itself)? Turreted launchers ignore
 * `shooterMount` entirely — the turret rotates, so there is no chassis edge to pick — and
 * they must NOT be steered by the fire button the way a turretless drum/dumper is. One
 * predicate so every UI + sim site agrees, including any future turret variant. */
export function isTurreted(mode: ScoreMode | undefined): boolean {
  return mode === undefined || mode === 'turret' || mode === 'twinturret';
}
