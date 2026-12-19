import { describe, it, expect } from "vitest";
import type { Node } from "@xyflow/react";
import { frameFocusLayout } from "../canvas-frame-focus";
import { GRID_GAP } from "../canvas-arrange";
import { SPACE_GAP } from "../canvas-frame-geometry";
import { toCanvasSnapshot } from "../canvas-serialize";
import { decodeCanvasSnapshot } from "../canvas-snapshot-codec";
import { recordToNode } from "../canvas-node-factory";
import { captureShapeSnapshot, restoreMemberGeometry, restoreShapes, shapeSnapshotsEqual } from "../canvas-shape-history";
import {
  SPLIT_MIN_H,
  SPLIT_MIN_W,
  frameSplitOf,
  liveSplitRows,
  normalizeFrameSplit,
  resizePair,
  resizeSplit,
  splitDividers,
  splitOrder,
  swapInSplit,
  withFrameSplit,
  type FrameSplit,
} from "../canvas-frame-split";

const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, position: { x: 0, y: 0 }, data: {}, ...extra });
const frame = (id: string, split?: FrameSplit): Node =>
  node(id, { type: "frame", width: 1600, height: 900, position: { x: 0, y: 0 }, data: { title: id, ...(split ? { split } : {}) } });
const member = (id: string, x: number, y: number, type = "agent"): Node =>
  node(id, { type, width: 500, height: 400, position: { x, y }, data: { frameId: "F" } });

const AREA = { width: 1600, height: 900 };

/** Apply a layout's boxes to the nodes, like useCanvasNodes.applyLayoutBoxes. */
function applied(nodes: Node[], boxes: Map<string, { x: number; y: number; width: number; height: number }>): Node[] {
  return nodes.map((n) => {
    const b = boxes.get(n.id);
    return b ? { ...n, position: { x: b.x, y: b.y }, width: b.width, height: b.height } : n;
  });
}

describe("resizePair", () => {
  it("moves the shared edge by the delta", () => {
    expect(resizePair([500, 500], 0, 100, 200)).toEqual([600, 400]);
  });
  it("clamps so neither neighbour drops below the minimum", () => {
    expect(resizePair([500, 500], 0, 400, 200)).toEqual([800, 200]);
    expect(resizePair([500, 500], 0, -400, 200)).toEqual([200, 800]);
  });
  it("leaves other entries alone and keeps the pair's total", () => {
    const out = resizePair([300, 500, 500], 1, 50, 200);
    expect(out).toEqual([300, 550, 450]);
  });
  it("does nothing when the pair is already too small to share", () => {
    expect(resizePair([150, 150], 0, 30, 200)).toEqual([150, 150]);
  });
});

describe("splitOrder", () => {
  const ws = [member("a", 0, 0), member("b", 600, 0), member("c", 0, 500)];
  it("is reading order when the Space has no split", () => {
    expect(splitOrder(ws, null).map((n) => n.id)).toEqual(["a", "b", "c"]);
  });
  it("follows the stored order; members it does not list follow in reading order; stale ids drop", () => {
    expect(splitOrder(ws, { order: ["c", "gone", "a"] }).map((n) => n.id)).toEqual(["c", "a", "b"]);
  });
});

describe("normalizeFrameSplit", () => {
  it("keeps a valid split", () => {
    const s = { order: ["a", "b"], rows: [1], cols: [[2, 1]] };
    expect(normalizeFrameSplit(s)).toEqual(s);
  });
  it("drops junk", () => {
    expect(normalizeFrameSplit(null)).toBeUndefined();
    expect(normalizeFrameSplit({ order: [] })).toBeUndefined();
    expect(normalizeFrameSplit({ order: ["a", 3] })).toEqual({ order: ["a"] });
    expect(normalizeFrameSplit({ order: ["a"], rows: [1, -2], cols: [[1, Number.NaN]] })).toEqual({ order: ["a"] });
  });
});

describe("Frame tiling follows the split (decision 35)", () => {
  const base = [frame("F"), member("a", 0, 100), member("b", 600, 100), member("c", 1200, 100)];

  it("without a split the tiling is unchanged: reading order, equal widths", () => {
    const boxes = frameFocusLayout(base, "F", AREA)!.boxes;
    const [a, b, c] = ["a", "b", "c"].map((id) => boxes.get(id)!);
    expect(a.x).toBeLessThan(b.x);
    expect(b.x).toBeLessThan(c.x);
    expect(a.width).toBeCloseTo(b.width, 5);
  });

  it("the stored order decides the place of each pane", () => {
    const nodes = withFrameSplit(base, "F", { order: ["c", "a", "b"] });
    const boxes = frameFocusLayout(nodes, "F", AREA)!.boxes;
    expect(boxes.get("c")!.x).toBeLessThan(boxes.get("a")!.x);
    expect(boxes.get("a")!.x).toBeLessThan(boxes.get("b")!.x);
  });

  it("column weights size the slots of a row and the row still fills the width", () => {
    const nodes = withFrameSplit(base, "F", { order: ["a", "b", "c"], cols: [[2, 1, 1]] });
    const boxes = frameFocusLayout(nodes, "F", AREA)!.boxes;
    const [a, b, c] = ["a", "b", "c"].map((id) => boxes.get(id)!);
    expect(a.width / b.width).toBeCloseTo(2, 5);
    expect(b.width).toBeCloseTo(c.width, 5);
    expect(b.x).toBeCloseTo(a.x + a.width + SPACE_GAP, 5);
    expect(c.x + c.width - a.x).toBeCloseTo(AREA.width, 5);
  });

  it("row weights size the rows", () => {
    const four = [frame("F"), member("a", 0, 0), member("b", 600, 0), member("c", 0, 500), member("d", 600, 500)];
    const nodes = withFrameSplit(four, "F", { order: ["a", "b", "c", "d"], rows: [3, 1] });
    const boxes = frameFocusLayout(nodes, "F", { width: 1600, height: 1600 })!.boxes;
    expect(boxes.get("a")!.height / boxes.get("c")!.height).toBeCloseTo(3, 5);
    expect(boxes.get("c")!.y).toBeCloseTo(boxes.get("a")!.y + boxes.get("a")!.height + SPACE_GAP, 5);
  });

  it("weights whose shape no longer matches the grid fall back to equal sizes", () => {
    const nodes = withFrameSplit(base, "F", { order: ["a", "b", "c"], cols: [[3, 1]], rows: [1, 1] });
    const boxes = frameFocusLayout(nodes, "F", AREA)!.boxes;
    expect(boxes.get("a")!.width).toBeCloseTo(boxes.get("b")!.width, 5);
  });
});

describe("live split rows and dividers", () => {
  const tiled = (split?: FrameSplit) => {
    const nodes = [frame("F", split), member("a", 0, 100), member("b", 600, 100), member("c", 1200, 100)];
    return applied(nodes, frameFocusLayout(nodes, "F", AREA)!.boxes);
  };

  it("reads one row of three slots from a tiled Space", () => {
    const rows = liveSplitRows(tiled(), "F");
    expect(rows).toHaveLength(1);
    expect(rows[0].slots.map((s) => s.ids)).toEqual([["a"], ["b"], ["c"]]);
  });

  it("puts one divider in each gap between neighbours", () => {
    const rows = liveSplitRows(tiled(), "F");
    const ds = splitDividers(rows);
    expect(ds.map((d) => [d.kind, d.row, d.index])).toEqual([["col", 0, 0], ["col", 0, 1]]);
    const a = rows[0].slots[0];
    // The hit area is GRID_GAP wide and centred on the 6px seam.
    expect(ds[0].width).toBeCloseTo(GRID_GAP, 5);
    expect(ds[0].x + ds[0].width / 2).toBeCloseTo(a.x + a.width + SPACE_GAP / 2, 5);
  });

  it("dragging a divider moves the edge, keeps the order and survives the next tiling", () => {
    const nodes = tiled();
    const rows = liveSplitRows(nodes, "F");
    const [d0] = splitDividers(rows);
    const split = resizeSplit(rows, d0, 120);
    expect(split.order).toEqual(["a", "b", "c"]);
    const next = withFrameSplit(nodes, "F", split);
    expect(frameSplitOf(next.find((n) => n.id === "F"))).toEqual(split);
    // Leaving and re-entering Focus tiles again: the sizes come back.
    const boxes = frameFocusLayout(next, "F", AREA)!.boxes;
    expect(boxes.get("a")!.width).toBeCloseTo(rows[0].slots[0].width + 120, 5);
    expect(boxes.get("b")!.width).toBeCloseTo(rows[0].slots[1].width - 120, 5);
    expect(boxes.get("c")!.width).toBeCloseTo(rows[0].slots[2].width, 5);
  });

  it("a divider never makes a pane smaller than the minimum", () => {
    const rows = liveSplitRows(tiled(), "F");
    const [d0] = splitDividers(rows);
    const split = resizeSplit(rows, d0, -5000);
    expect(split.cols![0][0]).toBe(SPLIT_MIN_W);
  });

  it("a row divider resizes the rows, floored at the minimum height", () => {
    const four = [frame("F"), member("a", 0, 0), member("b", 600, 0), member("c", 0, 500), member("d", 600, 500)];
    const nodes = applied(four, frameFocusLayout(four, "F", { width: 1600, height: 1600 })!.boxes);
    const rows = liveSplitRows(nodes, "F");
    expect(rows.map((r) => r.slots.length)).toEqual([2, 2]);
    const rowDivider = splitDividers(rows).find((d) => d.kind === "row")!;
    expect(resizeSplit(rows, rowDivider, -5000).rows![0]).toBe(SPLIT_MIN_H);
  });

  it("swapping two panes exchanges their places and keeps the slot sizes", () => {
    const nodes = tiled({ order: ["a", "b", "c"], cols: [[2, 1, 1]] });
    const rows = liveSplitRows(nodes, "F");
    const split = swapInSplit(rows, "a", "c");
    expect(split.order).toEqual(["c", "b", "a"]);
    const boxes = frameFocusLayout(withFrameSplit(nodes, "F", split), "F", AREA)!.boxes;
    expect(boxes.get("c")!.x).toBeLessThan(boxes.get("b")!.x);
    expect(boxes.get("c")!.width / boxes.get("b")!.width).toBeCloseTo(2, 5);
  });

  it("a swap with an unknown pane is a no-op", () => {
    const rows = liveSplitRows(tiled(), "F");
    expect(swapInSplit(rows, "a", "zz").order).toEqual(["a", "b", "c"]);
  });

  it("small cards sharing a slot stay one slot", () => {
    const nodes0 = [frame("F"), member("a", 0, 0), member("n1", 600, 0, "note"), member("n2", 600, 200, "note")];
    const nodes = applied(nodes0, frameFocusLayout(nodes0, "F", AREA)!.boxes);
    const rows = liveSplitRows(nodes, "F");
    expect(rows[0].slots.map((s) => s.ids)).toEqual([["a"], ["n1", "n2"]]);
  });
});

describe("the split persists with the Frame", () => {
  it("survives save, load and the reopened tiling", () => {
    const split: FrameSplit = { order: ["b", "a"], rows: [1], cols: [[3, 1]] };
    const nodes = [frame("F", split), member("a", 0, 0), member("b", 600, 0)];
    const snap = toCanvasSnapshot({ id: "default", rootDir: "/app", nodes, edges: [], noteContent: new Map() });
    const decoded = decodeCanvasSnapshot(JSON.parse(JSON.stringify(snap)));
    if (!decoded.ok) throw new Error(decoded.error);
    const reopened = decoded.snapshot.nodes.map((r) => recordToNode(r, "/app", null));
    expect(frameSplitOf(reopened.find((n) => n.id === "F"))).toEqual(split);
    const boxes = frameFocusLayout(reopened, "F", AREA)!.boxes;
    expect(boxes.get("b")!.x).toBeLessThan(boxes.get("a")!.x);
    expect(boxes.get("b")!.width / boxes.get("a")!.width).toBeCloseTo(3, 5);
  });

  it("a Frame without a split saves none", () => {
    const snap = toCanvasSnapshot({ id: "default", rootDir: "/app", nodes: [frame("F")], edges: [], noteContent: new Map() });
    expect(snap.nodes[0]).not.toHaveProperty("split");
  });
});

describe("a split edit is one undo step (shape history)", () => {
  it("history sees the change, and restoring the before-snapshot puts the old split and boxes back", () => {
    const nodes0 = [frame("F"), member("a", 0, 100), member("b", 600, 100)];
    const before = applied(nodes0, frameFocusLayout(nodes0, "F", AREA)!.boxes);
    const split = swapInSplit(liveSplitRows(before, "F"), "a", "b");
    const withSplit = withFrameSplit(before, "F", split);
    const after = applied(withSplit, frameFocusLayout(withSplit, "F", AREA)!.boxes);
    const snapBefore = captureShapeSnapshot(before, []);
    expect(shapeSnapshotsEqual(snapBefore, captureShapeSnapshot(after, []))).toBe(false);
    const undone = restoreMemberGeometry(restoreShapes(after, snapBefore.placements), snapBefore.geometry);
    expect(frameSplitOf(undone.find((n) => n.id === "F"))).toBeNull();
    expect(undone.find((n) => n.id === "a")!.position).toEqual(before.find((n) => n.id === "a")!.position);
  });
});
