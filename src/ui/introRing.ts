/**
 * THE RING OF THE OTC OPENING, measured off the video. DOM-free, so `scripts/smoke.ts` pins it.
 *
 * All lengths are pixels of the 1920x1080 picture. The ring is one ellipse at one scale: its
 * outline and its stroke grow together, always centred on y = 540, so a frame is two numbers.
 */

export interface Ring {
  /** centre x; the centre y is always `RING_CY` */
  cx: number;
  /** the outer edge's horizontal radius */
  rx: number;
}

/** where the picture sits on screen, in CSS px: its top-left corner, its scale, and the screen */
export interface IntroBox {
  x: number;
  y: number;
  k: number;
  w: number;
  h: number;
}

const FPS = 60;
export const RING_CY = 540;
/** outer ry / rx */
const ASPECT = 1.1037;
/** stroke width / outer rx */
const STROKE = 0.1907;

/** first measured frame: the dot is still whole, one frame later it starts to empty */
export const RING_FIRST = 194;
/** the last trace of the letters is gone: from here the ring is drawn without the video */
export const RING_ALONE = 233;

/** [cx, rx] per frame from `RING_FIRST` */
const TABLE: readonly (readonly [number, number])[] = [
  [634.1, 52.2], [634.1, 52.1], [634.1, 52], [634.1, 51.9], [634.1, 51.8], [634.1, 51.9],
  [634.1, 52.1], [634.3, 52.7], [635.9, 53.9], [640.1, 55.7], [647, 57], [656.2, 58.2],
  [667.9, 59.9], [681, 61.1], [695.3, 62.9], [712, 64.2], [729.1, 66.5], [747.7, 68.4],
  [766.1, 70.4], [785.2, 73], [805, 75.4], [824, 78.2], [843, 81.2], [861.3, 84.7],
  [879, 87.5], [895.8, 91.9], [910.2, 95.9], [924, 100.1], [935.4, 105], [945.9, 110],
  [953, 115.4], [957.9, 121.8], [960, 128], [960, 134.6], [960, 142.2], [960, 150.4],
  [960, 160], [960, 170], [960, 180.1], [960, 192], [960, 204.2], [960, 218.1],
  [960, 233.7], [960, 249.9], [960, 267.9], [960, 287.8], [960, 308.4], [960, 332.2],
  [960, 358.2], [960, 387.7], [960, 418.4], [960, 453.9], [960, 492], [960, 534.1],
  [960, 581.6], [960, 633], [960, 690.2], [960, 754.2], [960, 825.8], [960, 904.1],
];
/** growth per frame at the end of the table, carried on for screens the video does not reach */
const GROWTH = 1.0947;

/**
 * How much of the dot's red is left inside the ring, per frame from `RING_FIRST`; then none. It
 * empties at once, with the wordmark still small, and the zoom goes through the outline alone (the
 * owner's call, after trying a dot that stayed solid until the camera was close).
 */
const RED: readonly number[] = [
  1, 0.98, 0.94, 0.88, 0.83, 0.74, 0.65, 0.56, 0.46, 0.36, 0.28, 0.19, 0.12, 0.06, 0.01,
];

/** seconds to frames, fractional */
export const frameAt = (seconds: number): number => seconds * FPS;

export function ringAt(frame: number): Ring {
  const i = Math.max(0, frame - RING_FIRST);
  const last = TABLE.length - 1;
  if (i >= last) return { cx: TABLE[last][0], rx: TABLE[last][1] * GROWTH ** (i - last) };
  const a = TABLE[Math.floor(i)];
  const b = TABLE[Math.floor(i) + 1];
  const f = i - Math.floor(i);
  return { cx: a[0] + (b[0] - a[0]) * f, rx: a[1] + (b[1] - a[1]) * f };
}

export const redAt = (frame: number): number =>
  frame < RING_FIRST ? 1 : (RED[Math.floor(frame - RING_FIRST)] ?? 0);

/** radii of the stroke's centre line, and its width: what a canvas `ellipse` + `stroke` takes */
export function ringStroke(r: Ring): { rx: number; ry: number; width: number } {
  const width = r.rx * STROKE;
  return { rx: r.rx - width / 2, ry: r.rx * ASPECT - width / 2, width };
}

/** true once the ring's inner edge is outside every corner of the screen: only the site is left */
export function ringCleared(r: Ring, box: IntroBox): boolean {
  const s = ringStroke(r);
  const rx = (s.rx - s.width / 2) * box.k;
  const ry = (s.ry - s.width / 2) * box.k;
  const cx = box.x + r.cx * box.k;
  const cy = box.y + RING_CY * box.k;
  const dx = Math.max(cx, box.w - cx) / rx;
  const dy = Math.max(cy, box.h - cy) / ry;
  return dx * dx + dy * dy <= 1;
}
