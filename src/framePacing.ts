/**
 * FRAME PACING — turns the browser's jittery frame deltas into the steady ones a fixed-step sim wants.
 *
 * ── THE PROBLEM ──────────────────────────────────────────────────────────────────────────────
 * The sim steps at a fixed 60 Hz (`SIM_DT`) out of an accumulator fed with the time since the
 * last frame. On a 60 Hz display the frame delta is NOT 16.667 ms: it wobbles by a millisecond
 * or two either way (rAF timestamps, GC, compositor). The accumulator then rounds that wobble
 * into whole ticks, so the sim steps ZERO ticks on one frame and TWO on the next. Nothing
 * drops, the average rate is right, and the robot still judders — the player reads "60 fps,
 * but not smooth", which is exactly the report.
 *
 * ── THE FIX ──────────────────────────────────────────────────────────────────────────────────
 * Learn the display's real frame period (the median of recent deltas, which a single slow
 * frame cannot move) and SNAP a delta that is within a small tolerance of a whole number of
 * periods onto that number. A frame that arrived 15.9 ms or 17.4 ms after the last one is
 * treated as the 16.67 ms it was meant to be, so on a 60 Hz panel every frame steps exactly one
 * tick. A delta that is not close to a multiple (a real hitch, a tab coming back) passes through
 * untouched, so the sim still catches up on genuinely lost time.
 *
 * TWO CASES, because they want opposite things from the drift:
 *   • The display is within `NOMINAL_TOLERANCE` of the sim's own step (a 60 Hz or 59.94 Hz panel).
 *     The period is LOCKED to the sim step and the frame delta becomes exactly one tick. Any
 *     difference from the wall clock is real (59.94 vs 60.00 is 0.1%), nothing is paid back, and
 *     the result is the whole point: not one 0-tick or 2-tick frame. The sim runs at the panel's
 *     rate rather than slipping a tick every 17 seconds. Match time is counted in ticks, so a
 *     three-minute match on a 59.94 Hz panel lasts 0.18 s longer on the wall clock.
 *   • Any other display (144 Hz, 165 Hz, 30 Hz under load). Ticks cannot line up with frames
 *     there, so the sim is made to run at the real rate: `debt` is the running difference
 *     between real and snapped time and is paid back `MAX_PAY_BACK_MS` at a time, far below
 *     anything visible.
 *
 * Pure and clock-free: callers hand it a delta, it hands one back. `src/game.ts` owns the one
 * instance and applies it to the delta that feeds the accumulator ONLY. The read-out's frame
 * times, the smoothing half-lives and the 3D alpha keep the raw delta, which is what they mean.
 * Replays are unaffected: a replay stores commands per TICK, never per frame.
 */

/** frame deltas kept for the period estimate (half a second at 60 Hz). */
export const PACE_WINDOW = 30;
/** samples needed before the period is trusted; until then the raw delta passes through. */
export const PACE_MIN_SAMPLES = 8;
/** a delta above this is a hidden tab or a stall, not a frame: it is never snapped or learned. */
export const PACE_MAX_FRAME_MS = 100;
/** the learned period must be a plausible display rate (500 Hz .. 25 Hz), or nothing is snapped. */
export const PACE_PERIOD_MIN_MS = 2;
export const PACE_PERIOD_MAX_MS = 40;
/** how far from a whole number of periods a delta may be and still snap, as a fraction of one period. */
export const PACE_SNAP_FRACTION = 0.12;
/** the most real-vs-snapped drift paid back on any one frame. */
export const MAX_PAY_BACK_MS = 0.25;
/**
 * a learned period this close to the sim step (fraction) is locked to it exactly; once locked it
 * stays locked until the period leaves `NOMINAL_RELEASE`. The window's median is itself noisy
 * (about 0.15 ms on a 60 Hz panel), so a single threshold would flip in and out of the lock and
 * each flip is one uneven frame.
 */
export const NOMINAL_TOLERANCE = 0.03;
export const NOMINAL_RELEASE = 0.06;

export class FramePacer {
  /** `nominalMs`: the sim's fixed step in ms (1000 / 60) */
  constructor(private readonly nominalMs = 1000 / 60) {}

  private ring: number[] = [];
  private head = 0;
  private debt = 0;
  private lockedToNominal = false;

  /** the learned display period in ms, or 0 while it is still unknown. */
  period(): number {
    if (this.ring.length < PACE_MIN_SAMPLES) return 0;
    const sorted = this.ring.slice().sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const p = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return p >= PACE_PERIOD_MIN_MS && p <= PACE_PERIOD_MAX_MS ? p : 0;
  }

  /** forget everything learned (a new match, a display change, coming back from a hidden tab). */
  reset(): void {
    this.ring.length = 0;
    this.head = 0;
    this.debt = 0;
    this.lockedToNominal = false;
  }

  /** the delta to feed the accumulator for a frame that really took `rawMs`. */
  next(rawMs: number): number {
    if (!(rawMs > 0) || rawMs > PACE_MAX_FRAME_MS) {
      // not a frame: a stall. Do not learn from it and do not carry debt across it, the sim is
      // about to catch up on the whole gap anyway.
      this.debt = 0;
      return rawMs;
    }
    if (this.ring.length < PACE_WINDOW) this.ring.push(rawMs);
    else {
      this.ring[this.head] = rawMs;
      this.head = (this.head + 1) % PACE_WINDOW;
    }
    const learned = this.period();
    if (learned === 0) return rawMs;

    const off = Math.abs(learned - this.nominalMs) / this.nominalMs;
    this.lockedToNominal = off <= (this.lockedToNominal ? NOMINAL_RELEASE : NOMINAL_TOLERANCE);
    const locked = this.lockedToNominal;
    const period = locked ? this.nominalMs : learned;
    const k = Math.max(1, Math.round(rawMs / period));
    const snapped = k * period;
    let used = Math.abs(rawMs - snapped) <= period * PACE_SNAP_FRACTION ? snapped : rawMs;
    if (locked) return used;

    // keep the sim on the wall clock: pay back what snapping took or gave, a little at a time
    this.debt += rawMs - used;
    const pay = Math.max(-MAX_PAY_BACK_MS, Math.min(MAX_PAY_BACK_MS, this.debt));
    used += pay;
    this.debt -= pay;
    return used;
  }
}

// ── DRAWING BETWEEN TICKS ──────────────────────────────────────────────────────────────────────
// A 120 Hz panel gets two frames per 60 Hz tick. Drawing the same tick twice shows 60 fps motion
// on a 120 fps screen, which is the "it is not smooth" report on a fast monitor. The fix is the
// standard one: keep the pose from one tick ago and draw `lerp(previous, current, alpha)`, where
// alpha is the accumulator's leftover fraction of a tick. It costs one tick of display delay, so
// it is used ONLY when the display is fast enough to need it (`INTERP_BELOW_MS`): on a 60 Hz
// panel every frame is already exactly one tick and interpolating would only add latency.

/** interpolate only when the learned frame period is under this (about 75 Hz and faster). */
export const INTERP_BELOW_MS = 13.4;
/** a move longer than this in one tick is a teleport (spawn, restock, respawn), never drawn halfway. */
export const INTERP_SNAP_IN = 12;

export const lerpNum = (a: number, b: number, t: number): number => a + (b - a) * t;
/** shortest-arc angle lerp */
export const lerpAng = (a: number, b: number, t: number): number =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** should the renderer draw between ticks, given the pacer's learned period (0 = not learned yet)? */
export const shouldInterpolate = (periodMs: number): boolean => periodMs > 0 && periodMs < INTERP_BELOW_MS;

/** the pose to draw: `prev` -> `cur` at `alpha`, or `cur` itself when the move was a teleport. */
export function interpPose(
  prev: { x: number; y: number; heading: number },
  cur: { x: number; y: number; heading: number },
  alpha: number,
): { x: number; y: number; heading: number } {
  if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > INTERP_SNAP_IN) return cur;
  return { x: lerpNum(prev.x, cur.x, alpha), y: lerpNum(prev.y, cur.y, alpha), heading: lerpAng(prev.heading, cur.heading, alpha) };
}
