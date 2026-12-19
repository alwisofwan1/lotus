import type { Node } from "@xyflow/react";
import { GRID_GAP, SOLO_SMALL_HEIGHT_RATIO, isSmallNode, isTiledCanvasNode, splitIntoSlots } from "./canvas-arrange";
import { frameBoxOf } from "./canvas-frame-space";
import { frameMembers, isFrameNode } from "./canvas-frames";
import { normalizeFrameSplit, type FrameSplit } from "./canvas-frame-split-data";

export { normalizeFrameSplit, type FrameSplit } from "./canvas-frame-split-data";

/**
 * A Space's split: the order of its panes and the sizes the user dragged them to (Space Focus). Pure.
 *
 * It is NOT a second layout. It lives on the Frame node (`data.split`, persisted with the board) and is an
 * input to the one Frame member tiling (decision 35, canvas-frame-focus.ts): `order` replaces reading order,
 * `rows`/`cols` are relative weights for the grid's rows and for the slots of each row. A Space without a
 * split tiles exactly as before. Weights whose shape no longer fits the grid (a pane opened or closed) are
 * ignored there and the grid falls back to equal sizes; the order keeps working, new panes join the end.
 */

/** Smallest pane a divider may leave, in flow units (≈ screen px in Focus, where zoom is about 1). */
export const SPLIT_MIN_W = 240;
export const SPLIT_MIN_H = 160;

export function frameSplitOf(frame: Node | undefined): FrameSplit | null {
  if (!frame || !isFrameNode(frame)) return null;
  return normalizeFrameSplit((frame.data as { split?: unknown } | undefined)?.split) ?? null;
}

/** The nodes with `split` stored on the Frame `frameId`. */
export function withFrameSplit(nodes: readonly Node[], frameId: string, split: FrameSplit): Node[] {
  return nodes.map((n) => (n.id === frameId && isFrameNode(n) ? { ...n, data: { ...n.data, split } } : n));
}

const readingOrder = (a: Node, b: Node) => a.position.y - b.position.y || a.position.x - b.position.x;

/** `windows` in split order: the stored order first, the rest in reading order (the tiling's old rule). */
export function splitOrder(windows: readonly Node[], split: FrameSplit | null): Node[] {
  const byId = new Map(windows.map((w) => [w.id, w]));
  const listed: Node[] = [];
  for (const id of split?.order ?? []) {
    const w = byId.get(id);
    if (w && byId.delete(id)) listed.push(w);
  }
  return [...listed, ...[...byId.values()].sort(readingOrder)];
}

/** Move the edge between `sizes[index]` and `sizes[index + 1]` by `delta`; neither drops below `min`. */
export function resizePair(sizes: readonly number[], index: number, delta: number, min: number): number[] {
  const out = [...sizes];
  const a = sizes[index];
  const b = sizes[index + 1];
  if (a === undefined || b === undefined || a + b < 2 * min) return out;
  const d = Math.min(Math.max(delta, min - a), b - min);
  out[index] = a + d;
  out[index + 1] = b - d;
  return out;
}

export interface SplitSlot {
  ids: string[];
  x: number;
  width: number;
}

export interface SplitRow {
  top: number;
  height: number;
  slots: SplitSlot[];
}

/**
 * The split as it stands on the board: rows of slots read from the members' current boxes, in split order,
 * minimized panes left out (only drawn in Focus, where they are hidden).
 * A row ends where the next slot starts on a new line. Slot height is the grid cell, so a solo small card
 * (drawn shorter than its cell) and a stacked small pair both count as a full cell.
 */
export function liveSplitRows(nodes: readonly Node[], frameId: string): SplitRow[] {
  const frame = nodes.find((n) => n.id === frameId && isFrameNode(n));
  if (!frame) return [];
  const split = frameSplitOf(frame);
  // Minimized panes (Space Focus, canvas-space-minimize.ts) are out of the split: no grip, no divider.
  const minimized = new Set(split?.minimized ?? []);
  const windows = frameMembers(nodes, frameId).filter((n) => isTiledCanvasNode(n) && !minimized.has(n.id));
  const slots = splitIntoSlots(splitOrder(windows, split));
  const rows: SplitRow[] = [];
  let prevX = -Infinity;
  for (const slot of slots) {
    const first = frameBoxOf(slot[0]);
    const last = frameBoxOf(slot[slot.length - 1]);
    const height =
      slot.length === 2 ? last.y + last.h - first.y : isSmallNode(slot[0]) ? first.h / SOLO_SMALL_HEIGHT_RATIO : first.h;
    const row = rows[rows.length - 1];
    if (!row || Math.abs(first.y - row.top) > 1 || first.x <= prevX) {
      rows.push({ top: first.y, height, slots: [] });
    } else {
      row.height = Math.max(row.height, height);
    }
    rows[rows.length - 1].slots.push({ ids: slot.map((n) => n.id), x: first.x, width: first.w });
    prevX = first.x;
  }
  return rows;
}

export interface SplitDivider {
  kind: "col" | "row";
  /** col: the row it sits in; row: the row above it. */
  row: number;
  /** col: the slot left of it; row: same as `row`. */
  index: number;
  /** The gap it covers, in flow coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One divider in each gap: between neighbouring slots of a row, and between neighbouring rows. */
export function splitDividers(rows: readonly SplitRow[]): SplitDivider[] {
  const out: SplitDivider[] = [];
  rows.forEach((row, r) => {
    for (let i = 0; i + 1 < row.slots.length; i++) {
      const left = row.slots[i];
      const x = left.x + left.width;
      const gap = row.slots[i + 1].x - x;
      // A seam narrower than GRID_GAP (a Space's 6px) still gets a GRID_GAP hit area, centred on the seam.
      const width = Math.max(GRID_GAP, gap);
      out.push({ kind: "col", row: r, index: i, x: x - (width - gap) / 2, y: row.top, width, height: row.height });
    }
  });
  if (rows.length > 1) {
    const left = Math.min(...rows.flatMap((r) => r.slots.map((s) => s.x)));
    const right = Math.max(...rows.flatMap((r) => r.slots.map((s) => s.x + s.width)));
    for (let r = 0; r + 1 < rows.length; r++) {
      const y = rows[r].top + rows[r].height;
      const gap = rows[r + 1].top - y;
      const height = Math.max(GRID_GAP, gap);
      out.push({ kind: "row", row: r, index: r, x: left, y: y - (height - gap) / 2, width: right - left, height });
    }
  }
  return out;
}

/** The split that keeps the board as it stands: its order, and its current sizes as weights. */
export function splitFromRows(rows: readonly SplitRow[]): FrameSplit {
  return {
    order: rows.flatMap((r) => r.slots.flatMap((s) => s.ids)),
    rows: rows.map((r) => r.height),
    cols: rows.map((r) => r.slots.map((s) => s.width)),
  };
}

/** Drag `divider` by `delta` flow units: the two neighbours share the move, both kept at the minimum. */
export function resizeSplit(rows: readonly SplitRow[], divider: SplitDivider, delta: number): FrameSplit {
  const split = splitFromRows(rows);
  if (divider.kind === "row") return { ...split, rows: resizePair(split.rows!, divider.index, delta, SPLIT_MIN_H) };
  const cols = split.cols!.map((c, r) => (r === divider.row ? resizePair(c, divider.index, delta, SPLIT_MIN_W) : c));
  return { ...split, cols };
}

/** Swap two panes' places in the split; the slot sizes stay where they are. Unknown ids change nothing. */
export function swapInSplit(rows: readonly SplitRow[], a: string, b: string): FrameSplit {
  const split = splitFromRows(rows);
  const i = split.order.indexOf(a);
  const j = split.order.indexOf(b);
  if (i < 0 || j < 0 || i === j) return split;
  const order = [...split.order];
  [order[i], order[j]] = [order[j], order[i]];
  return { ...split, order };
}
