/**
 * FLIP for a Space Focus re-tile (swap, divider drag, minimize, restore), approved in mockups/space-flip-stage.html.
 *
 * Before: a re-tile wrote new node positions AND sizes; React Flow's wrapper glided the position (a CSS
 * transform transition) but the size jumped on the first frame, so panes snapped to their new width and then
 * slid. FLIP (First, Last, Invert, Play): read every pane's rect, let the new layout land in ONE commit with
 * the wrapper transition off, then play each pane's inner element from its old rect back to identity on a
 * spring. Only `transform` animates; the layout is final from the first frame, so a terminal refits once.
 *
 * The inverse is applied to the wrapper's FIRST CHILD, not the wrapper: React Flow owns the wrapper's transform.
 * The child sits inside the zoomed viewport, so a screen-px delta is divided by the zoom.
 */

export interface FlipRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipDelta {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

const EPS_PX = 0.5;
const EPS_SCALE = 0.002;
/** How many frames to wait for React Flow to commit the new layout before giving up. */
const MAX_WAIT_FRAMES = 8;

/** The transform (in the child's flow units) that puts a pane now at `last` back where it was (`first`). */
export function flipDelta(first: FlipRect, last: FlipRect, zoom: number): FlipDelta | null {
  if (first.width <= 0 || first.height <= 0 || last.width <= 0 || last.height <= 0) return null;
  const z = zoom > 0 ? zoom : 1;
  const dx = (first.left - last.left) / z;
  const dy = (first.top - last.top) / z;
  const sx = first.width / last.width;
  const sy = first.height / last.height;
  const still = Math.abs(dx * z) < EPS_PX && Math.abs(dy * z) < EPS_PX && Math.abs(sx - 1) < EPS_SCALE && Math.abs(sy - 1) < EPS_SCALE;
  return still ? null : { dx, dy, sx, sy };
}

const escapeId = (id: string) => id.replace(/["\\]/g, "\\$&");
const wrapperOf = (host: ParentNode, id: string) => host.querySelector<HTMLElement>(`.react-flow__node[data-id="${escapeId(id)}"]`);
const rectOf = (el: Element): FlipRect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

const held = new Map<HTMLElement, number>();

/**
 * Hold the panes for a FLIP: each wrapper's position transition is off, so the new layout lands in one frame
 * and the FLIP plays it on the inner element instead; the pane's backdrop blur is suspended like the arrange
 * hold. Set inline on the panes that move only: an attribute on the canvas root restyled every node on the
 * board as the motion started and again when it ended. Call BEFORE committing the new layout.
 */
export function holdFlipPanes(host: ParentNode, ids: readonly string[], ms: number): void {
  for (const id of ids) {
    const wrapper = wrapperOf(host, id);
    if (!wrapper) continue;
    const node = wrapper.querySelector<HTMLElement>(".canvas-node");
    wrapper.style.setProperty("transition", "none", "important");
    node?.style.setProperty("backdrop-filter", "none", "important");
    node?.style.setProperty("-webkit-backdrop-filter", "none", "important");
    window.clearTimeout(held.get(wrapper));
    held.set(
      wrapper,
      window.setTimeout(() => {
        held.delete(wrapper);
        wrapper.style.removeProperty("transition");
        node?.style.removeProperty("backdrop-filter");
        node?.style.removeProperty("-webkit-backdrop-filter");
      }, ms + 160),
    );
  }
}

/** First: where each pane is on screen now. Panes that are not rendered are skipped. */
export function captureFlipRects(host: ParentNode, ids: readonly string[]): Map<string, FlipRect> {
  const out = new Map<string, FlipRect>();
  for (const id of ids) {
    const el = wrapperOf(host, id);
    if (el) out.set(id, rectOf(el));
  }
  return out;
}

export interface FlipPlayOptions {
  zoom: number;
  easing: string;
  ms: number;
  /**
   * The visible stage (screen px). A pane that leaves it (maximize parks the others off-screen) fades out
   * where it was instead of flying away; a pane that enters it fades in at its new place instead of flying
   * in from off-screen. Without it every pane plays the FLIP.
   */
  stage?: FlipRect;
}

const overlaps = (a: FlipRect, b: FlipRect) =>
  a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;

/** Invert + Play: every pane that moved or resized plays from its old rect. Returns how many panes moved. */
export function playFlip(host: ParentNode, first: ReadonlyMap<string, FlipRect>, { zoom, easing, ms, stage }: FlipPlayOptions): number {
  let moved = 0;
  for (const [id, a] of first) {
    const wrapper = wrapperOf(host, id);
    const inner = wrapper?.firstElementChild as HTMLElement | null | undefined;
    if (!wrapper || !inner || typeof inner.animate !== "function") continue;
    const last = rectOf(wrapper);
    const d = flipDelta(a, last, zoom);
    if (!d) continue;
    moved++;
    const from = `translate(${d.dx}px, ${d.dy}px) scale(${d.sx}, ${d.sy})`;
    if (stage && overlaps(a, stage) && !overlaps(last, stage)) {
      // Leaving: stay where it was and fade out; once gone it is already at its off-stage place.
      inner.animate(
        [
          { transformOrigin: "0 0", transform: from, opacity: 1 },
          { transformOrigin: "0 0", transform: from, opacity: 0 },
        ],
        { duration: Math.round(ms * 0.45), easing: "ease-out" },
      );
    } else if (stage && !overlaps(a, stage) && overlaps(last, stage)) {
      // Entering: fade in at the new place, after the panes in view have started to make room.
      inner.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: Math.round(ms * 0.55),
        delay: Math.round(ms * 0.3),
        easing: "ease-out",
        fill: "backwards",
      });
    } else {
      inner.animate(
        [
          { transformOrigin: "0 0", transform: from },
          { transformOrigin: "0 0", transform: "none" },
        ],
        { duration: ms, easing },
      );
    }
  }
  return moved;
}

/** Whether any captured pane is somewhere else now (the new layout has been committed to the DOM). */
function layoutLanded(host: ParentNode, first: ReadonlyMap<string, FlipRect>, zoom: number): boolean {
  for (const [id, a] of first) {
    const el = wrapperOf(host, id);
    if (el && flipDelta(a, rectOf(el), zoom)) return true;
  }
  return false;
}

/**
 * Play the FLIP as soon as the new layout is in the DOM. Checked at the start of each frame (rAF runs before
 * the frame is painted), so the panes are inverted before the new layout is ever shown. Resolves with the
 * number of panes that moved (0 if the layout never changed within a few frames).
 */
export function flipWhenLanded(
  host: ParentNode,
  first: ReadonlyMap<string, FlipRect>,
  opts: FlipPlayOptions,
  raf: (cb: FrameRequestCallback) => number = requestAnimationFrame,
): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0;
    const tick = () => {
      if (layoutLanded(host, first, opts.zoom)) return resolve(playFlip(host, first, opts));
      if (++frames >= MAX_WAIT_FRAMES) return resolve(0);
      raf(tick);
    };
    raf(tick);
  });
}
