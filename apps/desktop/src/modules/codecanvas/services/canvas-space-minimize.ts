import type { Node } from "@xyflow/react";
import { isTiledCanvasNode } from "./canvas-arrange";
import { frameMembers, isFrameNode } from "./canvas-frames";
import { frameSplitOf, splitOrder, type FrameSplit } from "./canvas-frame-split";

/**
 * Minimize a pane of the Space in Focus to a Top Bar thumbnail. Pure.
 *
 * Minimized is part of the Space's split (`data.split.minimized`, saved with the board), not a second
 * layout: the one Frame member tiling skips a minimized pane, so the others re-tile into its room. It
 * skips it ONLY while that Space is in Focus. On the board every pane shows as usual, and entering
 * Focus again hides the same panes again.
 *
 * A minimized pane is never unmounted or moved: its node stays where it was, hidden with opacity
 * (its agent, PTY and renderer slot keep running). Its id keeps its place in `order`, so a restore
 * puts it back where it was. Minimize and restore drop the dragged sizes: the slot count changed, so
 * the old weights would not fit the grid anyway (canvas-frame-split.ts falls back to equal sizes).
 */

const windowsOf = (nodes: readonly Node[], frameId: string) => frameMembers(nodes, frameId).filter(isTiledCanvasNode);
const frameOf = (nodes: readonly Node[], frameId: string) => nodes.find((n) => n.id === frameId && isFrameNode(n));

/** The minimized ids stored on the Frame `frameId` that are still its window members, in minimize order. */
export function minimizedIn(nodes: readonly Node[], frameId: string): string[] {
  const stored = frameSplitOf(frameOf(nodes, frameId))?.minimized ?? [];
  if (stored.length === 0) return [];
  const members = new Set(windowsOf(nodes, frameId).map((n) => n.id));
  return stored.filter((id) => members.has(id));
}

/** The panes the tiling leaves out of `frameId`: its minimized ones, only while it is the Space in Focus. */
export function hiddenInFocus(nodes: readonly Node[], frameId: string, focusFrameId: string | null): ReadonlySet<string> {
  return new Set(focusFrameId === frameId ? minimizedIn(nodes, frameId) : []);
}

/** The window members still in the split (not minimized). A pane may be minimized only while 2+ are left. */
export function visibleIn(nodes: readonly Node[], frameId: string): Node[] {
  const hidden = new Set(minimizedIn(nodes, frameId));
  return windowsOf(nodes, frameId).filter((n) => !hidden.has(n.id));
}

/** Every window member in split order, minimized ones at their stored place. */
export function fullOrder(nodes: readonly Node[], frameId: string): string[] {
  return splitOrder(windowsOf(nodes, frameId), frameSplitOf(frameOf(nodes, frameId))).map((n) => n.id);
}

/** The split with `id` minimized; null when it is not a visible member or it is the last one left. */
export function minimizeSplit(nodes: readonly Node[], frameId: string, id: string): FrameSplit | null {
  const visible = visibleIn(nodes, frameId);
  if (visible.length < 2 || !visible.some((n) => n.id === id)) return null;
  return { order: fullOrder(nodes, frameId), minimized: [...minimizedIn(nodes, frameId), id] };
}

/**
 * The split with `id` back in its place; null when it is not minimized. `minimized` is always set, even
 * empty, so the split write never mistakes it for a handle's split and carries the old list back. `order` (a chip
 * dropped at a place in the Space) puts it there instead.
 */
export function restoreSplit(nodes: readonly Node[], frameId: string, id: string, order?: readonly string[]): FrameSplit | null {
  const minimized = minimizedIn(nodes, frameId);
  if (!minimized.includes(id)) return null;
  return { order: order ? [...order] : fullOrder(nodes, frameId), minimized: minimized.filter((m) => m !== id) };
}

/**
 * A split written by the split handles (a swap or a divider drag) only knows the visible panes. Keep the
 * minimized ones: their list, and each one's place in the order (re-inserted at its old index). A split
 * that sets `minimized` itself (a minimize or a restore) is taken as it is.
 */
export function carryMinimized(prev: FrameSplit | null, next: FrameSplit): FrameSplit {
  if (next.minimized !== undefined || !prev?.minimized?.length) return next;
  const order = next.order.filter((id) => !prev.minimized!.includes(id));
  for (const id of prev.minimized) {
    const at = prev.order.indexOf(id);
    order.splice(at < 0 ? order.length : Math.min(at, order.length), 0, id);
  }
  return { ...next, order, minimized: [...prev.minimized] };
}

/** A short name for a thumbnail's tooltip and label. */
export function paneLabel(node: Node): string {
  const d = (node.data ?? {}) as Record<string, unknown>;
  for (const key of ["title", "pageTitle", "label", "name", "agentName", "url"]) {
    const v = d[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return node.type ?? "Pane";
}
