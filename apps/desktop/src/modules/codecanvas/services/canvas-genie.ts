/**
 * The Genie effect for Space Focus minimize / restore: a pane funnels into its Top Bar thumbnail (and back
 * out), macOS style. The pane is cloned into N horizontal strips; per frame each strip is moved, scaled and
 * clipped to a trapezoid, so the outline reads as one continuous curve. Strips near the target narrow and
 * slide first. Geometry is pure ({@link genieFrame}); {@link runGenie} drives it on the DOM.
 *
 * The clone is the pane's own DOM. A terminal clones as its xterm DOM rows (a static copy, the live one
 * keeps running underneath). A Browser Node's page is a native WKWebView outside the DOM, so its clone is
 * the card chrome with an empty body: a plain placeholder card. That is deliberate (no bitmap snapshot):
 * the only native capture (`capture_canvas_browser_annotation_screenshot`) writes a new PNG file per call
 * and is an async round trip, so the animation would start late and leave a file behind each time.
 *
 * Reduced motion (or the canvas "smooth animations" setting off): no Genie, a short fade of one clone.
 */

export interface GenieRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GenieStripStyle {
  clipPath: string;
  transform: string;
  opacity: number;
}

export const GENIE_MS = 650;
export const GENIE_FADE_MS = 160;
const MAX_STRIPS = 48;
const MIN_STRIPS = 12;
/** Total cloned elements the strips may hold: a heavy pane (a full terminal) gets fewer, thicker strips. */
const CLONE_BUDGET = 24_000;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** How many strips for a pane of `elementCount` DOM elements. */
export function genieStripCount(elementCount: number): number {
  return Math.max(MIN_STRIPS, Math.min(MAX_STRIPS, Math.floor(CLONE_BUDGET / Math.max(1, elementCount))));
}

/**
 * Strip styles at progress `t` (0 = the pane at `S`, 1 = inside the thumbnail `T`). The target sits above
 * the pane (the Top Bar), so the top edge (u = 0) is nearest and moves first.
 */
export function genieFrame(S: GenieRect, T: GenieRect, t: number, n: number): GenieStripStyle[] {
  const band = S.height / n;
  const ys: number[] = [];
  const ls: number[] = [];
  const rs: number[] = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    const q = smooth((t - 0.42 * u) / 0.5); // horizontal funnel: the near edge narrows first
    const v = smooth((t - 0.22 - 0.3 * u) / 0.48); // vertical suck: the near edge slides in first
    ys.push(lerp(S.top + u * S.height, T.top + u * T.height, v));
    ls.push(lerp(S.left, T.left, q));
    rs.push(lerp(S.left + S.width, T.left + T.width, q));
  }
  const out: GenieStripStyle[] = [];
  const bh = band + 0.75; // a hair of overlap, so no seam shows between strips
  for (let k = 0; k < n; k++) {
    const h = Math.max(0.01, ys[k + 1] - ys[k]);
    // The strip covers the union of its top and bottom edge; clip-path trims it to the trapezoid.
    const l = Math.min(ls[k], ls[k + 1]);
    const r = Math.max(rs[k], rs[k + 1]);
    const sx = Math.max(0.01, r - l) / S.width;
    const lx = (x: number) => `${((x - l) / sx).toFixed(2)}px`;
    out.push({
      clipPath: `polygon(${lx(ls[k])} 0, ${lx(rs[k])} 0, ${lx(rs[k + 1])} ${bh}px, ${lx(ls[k + 1])} ${bh}px)`,
      transform: `translate(${l}px,${ys[k]}px) scale(${sx},${(h + 0.75) / bh})`,
      opacity: 1 - 0.5 * clamp((t - 0.82) / 0.18),
    });
  }
  return out;
}

/** A static copy of a pane for the animation: never hit-testable, never found by id, never hidden. */
export function cloneForGenie(source: HTMLElement, S: GenieRect): HTMLElement {
  const c = source.cloneNode(true) as HTMLElement;
  c.removeAttribute("id");
  c.removeAttribute("data-id");
  c.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  c.classList.add("canvas-genie-clone");
  Object.assign(c.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    margin: "0",
    transform: "none",
    transition: "none",
    opacity: "1",
    visibility: "visible",
    pointerEvents: "none",
    width: `${S.width}px`,
    height: `${S.height}px`,
  });
  return c;
}

/**
 * The fixed layer the strips live in. It sits inside the canvas (so the clone keeps the canvas theme
 * variables); if an ancestor makes `position: fixed` relative to itself, the offset is measured and undone.
 */
function genieLayer(host: HTMLElement): { el: HTMLElement; dx: number; dy: number } {
  const el = document.createElement("div");
  el.className = "canvas-genie-layer";
  el.setAttribute("aria-hidden", "true");
  host.appendChild(el);
  const r = el.getBoundingClientRect();
  return { el, dx: -r.left, dy: -r.top };
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

/** Run the Genie from progress `from` to `to` over `ms`; resolves once the strips are gone. */
export async function runGenie(opts: {
  host: HTMLElement;
  source: HTMLElement;
  S: GenieRect;
  T: GenieRect;
  from: 0 | 1;
  to: 0 | 1;
  ms?: number;
}): Promise<void> {
  const { host, source, from, to, ms = GENIE_MS } = opts;
  const layer = genieLayer(host);
  const shift = (r: GenieRect) => ({ ...r, left: r.left + layer.dx, top: r.top + layer.dy });
  const S = shift(opts.S);
  const T = shift(opts.T);
  const n = genieStripCount(source.getElementsByTagName("*").length + 1);
  const band = S.height / n;
  const proto = cloneForGenie(source, S);
  const strips: HTMLElement[] = [];
  for (let k = 0; k < n; k++) {
    const strip = document.createElement("div");
    strip.className = "canvas-genie-strip";
    strip.style.width = `${S.width}px`;
    strip.style.height = `${band + 0.75}px`;
    const c = k === n - 1 ? proto : (proto.cloneNode(true) as HTMLElement);
    c.style.top = `${-k * band}px`;
    strip.appendChild(c);
    layer.el.appendChild(strip);
    strips.push(strip);
  }
  const paint = (t: number) => {
    const styles = genieFrame(S, T, t, n);
    styles.forEach((s, k) => {
      const el = strips[k].style;
      el.clipPath = s.clipPath;
      el.transform = s.transform;
      el.opacity = String(s.opacity);
    });
  };
  try {
    paint(from);
    const t0 = await nextFrame();
    for (;;) {
      const now = await nextFrame();
      const x = clamp((now - t0) / ms);
      paint(lerp(from, to, x));
      if (x >= 1) break;
    }
  } finally {
    layer.el.remove();
  }
}

/** Reduced motion: one clone at `S` fades out (`to` 0) or in (`to` 1). */
export async function runGenieFade(opts: { host: HTMLElement; source: HTMLElement; S: GenieRect; to: 0 | 1; ms?: number }): Promise<void> {
  const { host, source, to, ms = GENIE_FADE_MS } = opts;
  const layer = genieLayer(host);
  const S = { ...opts.S, left: opts.S.left + layer.dx, top: opts.S.top + layer.dy };
  const c = cloneForGenie(source, S);
  Object.assign(c.style, { left: `${S.left}px`, top: `${S.top}px` });
  layer.el.appendChild(c);
  try {
    const anim = c.animate?.([{ opacity: 1 - to }, { opacity: to }], { duration: ms, easing: "ease-out", fill: "forwards" });
    if (anim) await anim.finished.catch(() => undefined);
  } finally {
    layer.el.remove();
  }
}
