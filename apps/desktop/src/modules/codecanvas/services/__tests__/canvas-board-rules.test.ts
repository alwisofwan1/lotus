import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import type { DrawApplication } from "../agent-draw/canvas-draw-runtime";
import { planDiagramDraw } from "../agent-draw/diagram-draw-plan";
import { boardAddRule, drawOnFocusedBoard, edgesOutsideBoard, outsideBoard, windowSpaceFor } from "../canvas-board-rules";
import { frameIdOf, membershipChangesForDrop, moveNodesToFrame, resolveAgentFrameRef } from "../canvas-frames";
import { placeNewWindowNode, wrapLooseWindowsInFrame } from "../canvas-frame-target";
import { frameNode, shapeNode } from "../canvas-node-factory";

const frame = (id: string, x: number, board = false): Node => {
  const n = frameNode({ id, title: id, position: { x, y: 0 }, size: { w: 1000, h: 800 } });
  return board ? { ...n, data: { ...n.data, board: true } } : n;
};
const win = (id: string, x = 0, frameId?: string): Node => ({ id, type: "terminal", position: { x, y: 100 }, width: 300, height: 200, data: frameId ? { frameId } : {} });
const shape = (id: string, x = 0, frameId?: string): Node => {
  const n = shapeNode({ id, position: { x, y: 100 }, shape: "rectangle", size: { w: 100, h: 60 } });
  return frameId ? { ...n, data: { ...n.data, frameId } } : n;
};
const far = frame("Far", 5000), near = frame("Near", 2400), board = frame("Board", 1200, true);
const homeOf = (nodes: Node[], id: string) => frameIdOf(nodes.find((n) => n.id === id)!);

describe("windows stay out of a Board", () => {
  it("opens a new window in the nearest other Space when the Board is active or named", () => {
    const nodes = [far, near, board];
    expect(windowSpaceFor(nodes, "Board")).toBe("Near");
    expect(placeNewWindowNode(nodes, win("t"), { activeFrameId: "Board" }).frameId).toBe("Near");
    expect(placeNewWindowNode(nodes, win("t"), { activeFrameId: "Far", explicitFrameId: "Board" }).frameId).toBe("Far");
  });
  it("makes a new Space when every Space is a Board", () => {
    const placed = placeNewWindowNode([board], win("t"), { activeFrameId: "Board" });
    expect(placed.createdFrame).toBe(true);
    expect(placed.frameId).not.toBe("Board");
  });
  it("ignores a window dropped on it or sent to it, and lets a shape in", () => {
    const t = win("t", 1500, "Near"), s = shape("s", 1500);
    const nodes = [near, board, t, s];
    expect(membershipChangesForDrop(nodes, [t, s])).toEqual([{ nodeId: "s", from: undefined, to: "Board" }]);
    expect(moveNodesToFrame(nodes, ["t", "s"], "Board").changes.map((c) => c.nodeId)).toEqual(["s"]);
  });
  it("tells an agent that names it why, without spawning", () => {
    expect(resolveAgentFrameRef([board], "Board")).toEqual({ error: expect.stringContaining("drawings only") });
  });
  it("moves a window saved inside a Board out of it on open; drawings stay", () => {
    const nodes = wrapLooseWindowsInFrame([near, board, win("t", 1300, "Board"), shape("s", 1300, "Board")]);
    expect([homeOf(nodes, "t"), homeOf(nodes, "s")]).toEqual(["Near", "Board"]);
    const clean = [near, board, win("t", 2500, "Near")];
    expect(wrapLooseWindowsInFrame(clean)).toBe(clean);
  });
});

describe("the Add panel on a Board", () => {
  it("names where other items open, or blocks them when there is nowhere", () => {
    expect(boardAddRule([near, board], "Near")).toBeNull();
    expect(boardAddRule([near, board], "Board")).toEqual({ text: expect.stringContaining("open in Near"), blocked: false });
    expect(boardAddRule([board], "Board")).toEqual({ text: expect.stringContaining("new Space"), blocked: false });
    expect(boardAddRule(["a", "b", "c", "d"].map((id, i) => frame(id, i * 1200, true)), "a")?.blocked).toBe(true);
  });
});

describe("only the Board shows while it is in Focus", () => {
  const nodes = [near, board, win("t", 2500, "Near"), shape("s", 1300, "Board"), shape("s2", 1400, "Board"), shape("loose", 1300)];
  it("lists everything else, and nothing on a plain Space", () => {
    expect(outsideBoard(nodes, "Board")).toEqual(["Near", "t", "loose"]);
    expect(outsideBoard(nodes, "Near")).toEqual([]);
    expect(outsideBoard(nodes, null)).toEqual([]);
  });
  it("hides wires that touch the outside", () => {
    const edges: Edge[] = [{ id: "in", source: "s", target: "s2" }, { id: "out", source: "s", target: "t" }];
    expect(edgesOutsideBoard(nodes, edges, "Board")).toEqual(["out"]);
  });
});

describe("what an agent draws on the Board in Focus belongs to it", () => {
  const diagram = (nodes: Node[]): DrawApplication => {
    let i = 0;
    const r = planDiagramDraw({ graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] }, title: "Flow", nodes, edges: [], baseAnchor: { x: 0, y: 0 }, makeId: () => `id${i++}`, measure: (t) => t.length * 8 });
    if ("error" in r) throw new Error(r.error);
    return r;
  };
  it("leaves the diagram's own Space out and joins its shapes to the Board", () => {
    const drawn = diagram([near, board]);
    expect(drawn.nodes.some((n) => n.type === "frame")).toBe(true);
    const on = drawOnFocusedBoard([near, board], drawn, "Board");
    expect(on.nodes.map((n) => [n.type, frameIdOf(n)])).toEqual([["shape", "Board"], ["shape", "Board"]]);
    expect(on.createdIds).toEqual(on.nodes.map((n) => n.id));
    expect(on.receipt.created).toBe(2);
  });
  it("changes nothing on a plain Space", () => {
    const drawn = diagram([near, board]);
    expect(drawOnFocusedBoard([near, board], drawn, "Near")).toBe(drawn);
  });
});
