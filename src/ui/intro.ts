/**
 * THE OTC OPENING, the half that needs the app: the site inside the O.
 *
 * `index.html`'s inline script owns the cover, the video, the failsafe and the decision
 * to play at all, because it has to exist before the first paint. It waits on the still wordmark
 * until `openIntro` hands it the ring. From there every frame is the video, then a hole cut
 * through the canvas along the ring, then the ring drawn again on top. The hole goes to the
 * MIDDLE of the stroke and the stroke covers its edge, so neither a black interior nor a seam
 * can show, whatever frame the browser had ready. See docs/area/ui.md, "A abertura".
 */
import { RING_ALONE, RING_CY, RING_FIRST, frameAt, redAt, ringAt, ringCleared, ringStroke } from './introRing';
import type { IntroBox } from './introRing';

interface OtcIntro {
  done: boolean;
  finish(): void;
  open(draw: (ctx: CanvasRenderingContext2D, box: IntroBox, t: number, video: HTMLVideoElement) => void): void;
}
declare global {
  interface Window {
    __otcIntro?: OtcIntro;
  }
}

/** the video's own two colours (bt709), and the ones in index.html's cover */
const BACKDROP = '#0d0f0f';
const RED = '#f81210';

export const introPlaying = (): boolean => !!window.__otcIntro && !window.__otcIntro.done;

/** the app has rendered: let the ring open over it. Harmless to call twice, or with no opening */
export function openIntro(): void {
  const intro = window.__otcIntro;
  if (!intro || intro.done) return;
  // [frame, performance.now()] when the ring took over from the video; its clock from then on
  let alone: [number, number] | null = null;

  const draw = (ctx: CanvasRenderingContext2D, box: IntroBox, t: number, video: HTMLVideoElement): void => {
    // the bias keeps a timestamp rounded down (3.2333) on its own frame
    let frame = Math.floor(frameAt(t) + 0.1);
    if (!alone && frame >= RING_ALONE) alone = [frame, performance.now()];
    if (alone) frame = alone[0] + frameAt((performance.now() - alone[1]) / 1000);

    ctx.fillStyle = BACKDROP;
    ctx.fillRect(0, 0, box.w, box.h);
    if (!alone) ctx.drawImage(video, box.x, box.y, 1920 * box.k, 1080 * box.k);
    if (frame < RING_FIRST) return;

    const ring = ringAt(frame);
    if (alone && ringCleared(ring, box)) return intro.finish();
    const s = ringStroke(ring);
    ctx.beginPath();
    ctx.ellipse(
      box.x + ring.cx * box.k,
      box.y + RING_CY * box.k,
      s.rx * box.k,
      s.ry * box.k,
      0,
      0,
      Math.PI * 2,
    );
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    // solid red until the zoom is close, then it fades over the SITE
    ctx.fillStyle = RED;
    ctx.globalAlpha = redAt(ring, box);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = RED;
    ctx.lineWidth = s.width * box.k;
    ctx.stroke();
  };

  // two frames: React has committed, but the page under the hole must have been painted too
  requestAnimationFrame(() => requestAnimationFrame(() => intro.open(draw)));
}
