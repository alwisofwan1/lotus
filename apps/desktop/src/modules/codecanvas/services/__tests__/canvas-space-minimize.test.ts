import { afterEach, describe, it, expect } from "vitest";
import type { Node } from "@xyflow/react";
import { frameFocusLayout } from "../canvas-frame-focus";
import { liveSplitRows, normalizeFrameSplit, withFrameSplit, type FrameSplit } from "../canvas-frame-split";
import { toCanvasSnapshot } from "../canvas-serialize";
import { decodeCanvasSnapshot } from "../canvas-snapshot-codec";
import { recordToNode } from "../canvas-node-factory";
import { canvasSpaceFocusStore } from "../canvas-space-focus-store";
import {
  carryMinimized,
  hiddenInFocus,
  minimizeSplit,
  minimizedIn,
  paneLabel,
  restoreSplit,
  visibleIn,
} from "../canvas-space-minimize";

const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, position: { x: 0, y: 0 }, data: {}, ...extra });
const frame = (id: string, split?: FrameSplit): Node =>
  node(id, { type: "frame", width: 1600, height: 900, position: { x: 0, y: 0 }, data: { title: id, ...(split ? { split } : {}) } });
const member = (id: string, x: number, y: number, type = "agent"): Node =>
  node(id, { type, width: 500, height: 400, position: { x, y }, data: { frameId: "F" } });

const AREA = { width: 1600, height: 900 };
const board = (split?: FrameSplit) => [frame("F", split), member("a", 0, 0), member("b", 600, 0), member("c", 1200, 0)];

afterEach(() => canvasSpaceFocusStore.reset());

describe("minimize state", () => {
  it("minimizes a visible pane and keeps it in the order", () => {
    const split = minimizeSplit(board(), "F", "b");
    expect(split).toEqual({ order: ["a", "b", "c"], minimized: ["b"] });
  });

  it("never minimizes the last visible pane, an unknown one or one already minimized", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["a", "b"] });
    expect(minimizeSplit(nodes, "F", "c")).toBeNull();
    expect(minimizeSplit(nodes, "F", "a")).toBeNull();
    expect(minimizeSplit(board(), "F", "zzz")).toBeNull();
  });

  it("restores a pane to its old place and drops the dragged sizes", () => {
    const nodes = board({ order: ["c", "b", "a"], rows: [1], cols: [[2, 1]], minimized: ["b", "a"] });
    expect(restoreSplit(nodes, "F", "b")).toEqual({ order: ["c", "b", "a"], minimized: ["a"] });
    expect(restoreSplit(nodes, "F", "c")).toBeNull();
    expect(restoreSplit(withFrameSplit(nodes, "F", { order: ["c", "b", "a"], minimized: ["a"] }), "F", "a")).toEqual({ order: ["c", "b", "a"], minimized: [] });
  });

  it("ignores stored ids that are no longer members", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["gone", "c"] });
    expect(minimizedIn(nodes, "F")).toEqual(["c"]);
    expect(visibleIn(nodes, "F").map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("hides minimized panes only for the Space in Focus", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["b"] });
    expect([...hiddenInFocus(nodes, "F", "F")]).toEqual(["b"]);
    expect([...hiddenInFocus(nodes, "F", null)]).toEqual([]);
    expect([...hiddenInFocus(nodes, "F", "G")]).toEqual([]);
  });

  it("carries the minimized panes through a split written by the handles", () => {
    const prev: FrameSplit = { order: ["a", "m", "b", "c"], minimized: ["m"] };
    expect(carryMinimized(prev, { order: ["c", "b", "a"] })).toEqual({ order: ["c", "m", "b", "a"], minimized: ["m"] });
    // A minimize or restore sets the list itself.
    expect(carryMinimized(prev, { order: ["a", "m", "b", "c"] , minimized: [] })).toEqual({ order: ["a", "m", "b", "c"], minimized: [] });
    expect(carryMinimized(null, { order: ["a"] })).toEqual({ order: ["a"] });
    // Restoring the last one sends an empty list, which is not carried back.
    const last: FrameSplit = { order: ["a", "b", "c"], minimized: ["b"] };
    expect(carryMinimized(last, restoreSplit(board(last), "F", "b")!)).toEqual({ order: ["a", "b", "c"], minimized: [] });
  });

  it("labels a pane by its title, else its kind", () => {
    expect(paneLabel(node("x", { type: "terminal", data: { title: " Build " } }))).toBe("Build");
    expect(paneLabel(node("x", { type: "browser", data: { url: "http://localhost:3000" } }))).toBe("http://localhost:3000");
    expect(paneLabel(node("x", { type: "terminal" }))).toBe("terminal");
  });
});

describe("persistence", () => {
  it("keeps the minimized list through normalize and a save/load round trip", () => {
    expect(normalizeFrameSplit({ order: ["a", "b"], minimized: ["b", "b", 3, ""] })).toEqual({ order: ["a", "b"], minimized: ["b"] });
    expect(normalizeFrameSplit({ order: ["a"], minimized: [] })).toEqual({ order: ["a"] });
    const nodes = board({ order: ["a", "b", "c"], minimized: ["c"] });
    const snap = toCanvasSnapshot({ id: "default", rootDir: "/app", nodes, edges: [], noteContent: new Map() });
    const decoded = decodeCanvasSnapshot(JSON.parse(JSON.stringify(snap)));
    if (!decoded.ok) throw new Error(decoded.error);
    const f = decoded.snapshot.nodes.map((r) => recordToNode(r, "/app", null)).find((n) => n.id === "F");
    expect((f?.data as { split?: FrameSplit }).split).toEqual({ order: ["a", "b", "c"], minimized: ["c"] });
  });
});

describe("layout membership", () => {
  it("leaves a minimized pane out of the tiling while its Space is in Focus; the rest fill its room", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["b"] });
    canvasSpaceFocusStore.enter("canvas", "F", null);
    const focused = frameFocusLayout(nodes, "F", AREA)!.boxes;
    expect(focused.has("b")).toBe(false);
    expect(focused.get("a")!.width).toBeGreaterThan(700);
    expect(focused.get("c")!.x).toBeGreaterThan(focused.get("a")!.x);
  });

  it("tiles every pane on the board (not in Focus)", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["b"] });
    const boxes = frameFocusLayout(nodes, "F", AREA)!.boxes;
    expect(["a", "b", "c"].every((id) => boxes.has(id))).toBe(true);
  });

  it("draws no grip or divider for a minimized pane", () => {
    const nodes = board({ order: ["a", "b", "c"], minimized: ["b"] });
    expect(liveSplitRows(nodes, "F").flatMap((r) => r.slots.flatMap((s) => s.ids))).toEqual(["a", "c"]);
  });
});
