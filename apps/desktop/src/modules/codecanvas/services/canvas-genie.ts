/**
 * Space Focus minimize / restore with reduced motion (or the canvas "smooth animations" setting off): the pane
 * picture fades in place ({@link runGenieFade}). With motion on, the pane eases into its chip and back as one
 * picture (services/space-pane-drag/ghost-flight.ts, mockups/canvas-drag-to-topbar.html), which replaced the arc
 * flight of mockups/canvas-minimize-chips.html.
 */
/** A box on screen, in CSS px. */
export interface GenieRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const GENIE_FADE_MS = 160;

type Bitmap = HTMLCanvasElement;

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
