import type { Node } from "@xyflow/react";
import type { ArrangeBox } from "../canvas-arrange";
import { frameBoxOf } from "../canvas-frame-space";
import { frameFocusLayout } from "../canvas-frame-focus";
import { liveSplitRows, splitFromRows, withFrameSplit, type FrameSplit } from "../canvas-frame-split";
import { fullOrder, minimizedIn, visibleIn } from "../canvas-space-minimize";

/**
 * Where the panes of the Space in Focus go when `id` is dropped at `index` (an index among the OTHER visible panes,
 * in split order). Pure: the split to write, and the boxes the tiling would give each pane, in flow units.
 *
 * `restoring` is a chip dragged into the Space: `id` is minimized now and joins the visible panes. Otherwise `id`
 * is a visible pane being moved. The slot sizes the user dragged stay with their slots (like a swap) when the
 * count of panes stays the same; a restore drops them, the grid has a slot more.
 */
export function previewSplit(
  nodes: readonly Node[],
  frameId: string,
  id: string,
  index: number,
  restoring: boolean,
): { split: FrameSplit; order: string[]; boxes: Map<string, ArrangeBox> } | null {
  const frame = nodes.find((n) => n.id === frameId);
  if (!frame) return null;
  const minimized = minimizedIn(nodes, frameId);
  const full = fullOrder(nodes, frameId).filter((x) => x !== id);
  const others = visibleInOrder(nodes, frameId).filter((x) => x !== id);
  // Insert before the other visible pane at `index`, or after the last one (minimized ids keep their places).
  const before = others[index];
  const at = before ? full.indexOf(before) : others.length ? full.indexOf(others[others.length - 1]) + 1 : full.length;
  const order = [...full.slice(0, at), id, ...full.slice(at)];
  const split: FrameSplit = restoring
    ? { order, minimized: minimized.filter((m) => m !== id) }
    : { ...splitFromRows(liveSplitRows(nodes, frameId)), order, minimized };
  const box = frameBoxOf(frame);
  const hidden = new Set(split.minimized);
  const layout = frameFocusLayout(withFrameSplit(nodes, frameId, split), frameId, { width: box.w, height: box.h }, hidden);
  return layout ? { split, order, boxes: layout.boxes } : null;
}

/** The visible panes of the Space in SPLIT order (visibleIn keeps the board's member order). */
export function visibleInOrder(nodes: readonly Node[], frameId: string): string[] {
  const visible = new Set(visibleIn(nodes, frameId).map((n) => n.id));
  return fullOrder(nodes, frameId).filter((id) => visible.has(id));
}

const running = new Map<HTMLElement, Animation>();

/**
 * Slide each pane wrapper to its preview box. The wrapper's own transform is React Flow's `translate(x, y)` in
 * flow units (it sits inside the viewport), so the preview is a transform in the same units, the size as a scale
 * from the top-left. Nothing on the board changes until the drop; each new target starts from where the pane is.
 */
export function slidePanes(host: ParentNode, boxes: ReadonlyMap<string, ArrangeBox>, sizes: ReadonlyMap<string, { width: number; height: number }>, ms: number, easing: string): void {
  for (const [id, b] of boxes) {
    const el = host.querySelector<HTMLElement>(`.react-flow__node[data-id="${id.replace(/["\\]/g, "\\$&")}"]`);
    const size = sizes.get(id);
    if (!el || !size || typeof el.animate !== "function" || size.width <= 0 || size.height <= 0) continue;
    const from = getComputedStyle(el).transform;
    running.get(el)?.cancel();
    el.style.transformOrigin = "0 0";
    const to = `translate(${b.x}px, ${b.y}px) scale(${b.width / size.width}, ${b.height / size.height})`;
    running.set(el, el.animate([{ transform: from === "none" ? to : from }, { transform: to }], { duration: ms, easing, fill: "forwards" }));
  }
}

/** Drop every preview at once (after the real split is written, or to put the panes back). */
export function clearSlides(animate?: { ms: number; easing: string }): void {
  for (const [el, a] of running) {
    if (animate && typeof el.animate === "function") {
      const from = getComputedStyle(el).transform;
      a.cancel();
      const back = el.animate([{ transform: from }, { transform: el.style.transform || "none" }], { duration: animate.ms, easing: animate.easing });
      back.finished.then(() => (el.style.transformOrigin = ""), () => undefined);
    } else {
      a.cancel();
      el.style.transformOrigin = "";
    }
  }
  running.clear();
}

/** True while any pane shows a preview place. */
export const slidesActive = (): boolean => running.size > 0;
