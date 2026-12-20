/**
 * TEAM LOGOS ON THE CANVAS (migration 0906) — one decoded image per URL, shared by every frame.
 *
 * The label pass asks once per remote robot per frame, so this must answer from a map and never
 * start a second load of the same URL. `null` until the image has decoded (and forever for a
 * URL that failed): the label then draws the name alone, which is what it drew before logos.
 *
 * `crossOrigin = 'anonymous'`: the game server answers `/api/logo/*` with CORS `*`, and without
 * it the image TAINTS the canvas — which would break every later read of its pixels (the replay
 * video export records this canvas).
 */
const cache = new Map<string, HTMLImageElement>();

export function logoImage(url: string | undefined): HTMLImageElement | null {
  if (!url || typeof Image === 'undefined') return null;
  let img = cache.get(url);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = url;
    cache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}
