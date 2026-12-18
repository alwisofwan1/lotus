/**
 * The flight for Space Focus minimize / restore: a picture of the pane flies on an arc into its Top Bar chip
 * (and back out), as approved in mockups/canvas-minimize-chips.html (it replaced the warped Genie of
 * mockups/space-flip-stage.html: Alwi asked for a quicker, cleaner motion that rises from below).
 *
 * ONE <canvas> over the canvas pane area paints a picture of the pane (services/motion/pane-bitmap.ts) on the
 * arc (services/motion/arc-flight.ts) once per frame. The layer lives inside the React Flow root, whose
 * stacking context sits under the Top Bar: the pane is drawn INTO the bar and seen through its glass, never on
 * top of the Space pills.
 *
 * Why a canvas and not DOM: the first Genie cut 48 clones of the pane into strips and re-clipped them every frame
 * (painted 1 frame of 39, froze the main thread for 3-4 s, plans/space-focus/DIAGNOSIS.md). One drawImage of
 * one bitmap per frame costs next to nothing.
 *
 * Reduced motion (or the canvas "smooth animations" setting off): {@link runGenieFade}, a short fade in place.
 */
import { ARC_MINIMIZE_MS, ARC_RESTORE_MS, arcProgress, drawArcFrame, type FlightRect } from "./motion/arc-flight";

export type GenieRect = FlightRect;

export const GENIE_FADE_MS = 160;

type Bitmap = HTMLCanvasElement;
type Picture = CanvasImageSource;

/**
 * The fixed layer the Genie draws in. It sits inside the canvas (keeps the canvas theme and stacking); if an
 * ancestor makes `position: fixed` relative to itself, the offset is measured and undone.
 */
function genieLayer(host: HTMLElement): { el: HTMLElement; shift: (r: GenieRect) => GenieRect } {
  const el = host.ownerDocument.createElement("div");
  el.className = "canvas-genie-layer";
  el.setAttribute("aria-hidden", "true");
  host.appendChild(el);
  const r = el.getBoundingClientRect();
  return { el, shift: (rect) => ({ ...rect, left: rect.left - r.left, top: rect.top - r.top }) };
}

/**
 * A canvas covering the layer, in CSS px units at device resolution. The size is set in CSS explicitly: a canvas
 * is a replaced element, and `inset: 0` alone leaves it at its pixel size (2× too big on Retina).
 */
function layerCanvas(layer: HTMLElement): CanvasRenderingContext2D | null {
  const doc = layer.ownerDocument;
  const view = doc.defaultView;
  const w = view?.innerWidth ?? 0;
  const h = view?.innerHeight ?? 0;
  const dpr = view?.devicePixelRatio || 1;
  const canvas = doc.createElement("canvas");
  canvas.className = "canvas-genie-canvas";
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  layer.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingQuality = "high";
  }
  return ctx;
}

function nextFrame(view: Window | null): Promise<number> {
  return new Promise((resolve) => {
    if (view?.requestAnimationFrame) view.requestAnimationFrame(resolve);
    else setTimeout(() => resolve(performance.now()), 16);
  });
}

/**
 * Fly the pane `into` the chip (minimize) or `out` of it (restore). `onProgress(u)` gets the point on the arc
 * every frame (0 = the pane, 1 = the chip) so the chip can take the last stretch over. Resolves when done.
 */
export async function runGenie(opts: {
  host: HTMLElement;
  S: GenieRect;
  T: GenieRect;
  bitmap: Picture;
  direction: "into" | "out";
  ms?: number;
  onProgress?: (p: number) => void;
}): Promise<void> {
  const layer = genieLayer(opts.host);
  const view = opts.host.ownerDocument.defaultView;
  try {
    const ctx = layerCanvas(layer.el);
    const S = layer.shift(opts.S);
    const T = layer.shift(opts.T);
    const ms = opts.ms ?? (opts.direction === "into" ? ARC_MINIMIZE_MS : ARC_RESTORE_MS);
    // Frame 0 is drawn now, not on the next frame: a caller that starts the Genie as the re-tile lands
    // (canvasSpaceSplitStore.landed) covers the pane it just hid before that frame is painted.
    const start = view?.performance.now() ?? 0;
    for (let now = start; ; now = await nextFrame(view)) {
      const t = ms > 0 ? Math.max(0, now - start) / ms : 1;
      const p = arcProgress(t, opts.direction);
      if (ctx) {
        ctx.clearRect(0, 0, view?.innerWidth ?? 0, view?.innerHeight ?? 0);
        drawArcFrame(ctx, opts.bitmap, S, T, p);
      }
      opts.onProgress?.(p);
      if (t >= 1) break;
    }
  } finally {
    layer.el.remove();
  }
}

/** Reduced motion: the pane picture fades out (`to` 0) or in (`to` 1) in place. */
export async function runGenieFade(opts: { host: HTMLElement; S: GenieRect; bitmap: Bitmap; to: 0 | 1; ms?: number }): Promise<void> {
  const layer = genieLayer(opts.host);
  try {
    const S = layer.shift(opts.S);
    const pic = opts.bitmap;
    pic.classList.add("canvas-genie-still");
    Object.assign(pic.style, { left: `${S.left}px`, top: `${S.top}px`, width: `${S.width}px`, height: `${S.height}px` });
    layer.el.appendChild(pic);
    const anim =
      typeof pic.animate === "function"
        ? pic.animate([{ opacity: 1 - opts.to }, { opacity: opts.to }], { duration: opts.ms ?? GENIE_FADE_MS, easing: "ease-out", fill: "both" })
        : null;
    if (anim) await anim.finished.catch(() => undefined);
  } finally {
    layer.el.remove();
  }
}
