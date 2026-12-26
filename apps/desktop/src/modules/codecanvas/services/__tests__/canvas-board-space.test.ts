import { afterEach, describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { appendBoardAt, boardBlockReason, canBecomeBoard, markAsBoard, nextBoardTitle, untiledFrameBounds } from "../canvas-board-space";
import { frameFocusLayout } from "../canvas-frame-focus";
import { frameGridLayout } from "../canvas-frame-grid";
import { liveSplitRows } from "../canvas-frame-split";
import { placeNewWindowNode } from "../canvas-frame-target";
import { frameIdOf, isBoardFrame, membershipChangesForDrop } from "../canvas-frames";
import { frameNode, recordToNode, shapeNode } from "../canvas-node-factory";
import { toCanvasSnapshot } from "../canvas-serialize";
import { decodeCanvasSnapshot } from "../canvas-snapshot-codec";
import { canvasSpaceFocusStore } from "../canvas-space-focus-store";

const frame = (id: string, title: string, x = 0, board = false) => frameNode({ id, title, position: { x, y: 0 }, size: { w: 800, h: 600 }, board });
const pane = (id: string, frameId: string, x = 0): Node => ({ id, type: "terminal", position: { x, y: 100 }, width: 300, height: 200, data: { frameId } });
const shape = (id: string, x: number, y: number) => shapeNode({ id, shape: "rectangle", position: { x, y }, size: { w: 100, h: 50 } });
const focus = (id: string) => canvasSpaceFocusStore.enter("c", id, null);

afterEach(() => canvasSpaceFocusStore.reset());

describe("making a Board", () => {
  it("is one new Space, named Board, that moves nothing else", () => {
    const before = [frame("a", "Space 1"), pane("t", "a")];
    const after = appendBoardAt(before, "b", { x: 0, y: 0 });
    expect(after.slice(0, 2)).toEqual(before);
    expect(after).toHaveLength(3);
    expect(isBoardFrame(after[2])).toBe(true);
    expect(after[2].data.title).toBe("Board");
    expect(nextBoardTitle(after)).toBe("Board 2");
  });

  it("an empty Space becomes the Board; a Space with content, or a Board, does not", () => {
    const nodes = [frame("a", "Space 1"), pane("t", "a"), frame("b", "Space 2", 900), frame("c", "Board", 1800, true)];
    expect(["a", "b", "c"].map((id) => canBecomeBoard(nodes, id))).toEqual([false, true, false]);
    expect(markAsBoard(nodes, "b")[2].data).toMatchObject({ board: true, title: "Board 2" });
    expect(markAsBoard([frame("x", "Login flow")], "x")[0].data.title).toBe("Login flow");
  });

  it("is blocked at four Spaces, except from an empty one", () => {
    const nodes = [frame("a", "Space 1"), pane("t", "a"), frame("b", "Space 2", 900), frame("c", "Space 3", 1800), frame("d", "Space 4", 2700)];
    expect(boardBlockReason(nodes, "a")).toMatch(/All 4 Spaces/);
    expect(boardBlockReason(nodes, "b")).toBeNull();
    expect(boardBlockReason(nodes.slice(0, 3), "a")).toBeNull();
  });
});

describe("what is in a Board", () => {
  it("a shape drawn while the Board is in Focus belongs to it, in place; elsewhere it stays loose", () => {
    const nodes = [frame("b", "Board", 0, true), frame("s", "Space 1", 900)];
    const draw = () => placeNewWindowNode(nodes, shape("r", -400, 30), { activeFrameId: "b" });
    expect(frameIdOf(draw().nodes[2])).toBeUndefined();
    focus("s");
    expect(frameIdOf(draw().nodes[2])).toBeUndefined();
    focus("b");
    const drawn = draw();
    expect(frameIdOf(drawn.nodes[2])).toBe("b");
    expect(drawn.nodes[2].position).toEqual({ x: -400, y: 30 });
    expect(drawn.frameId).toBeUndefined(); // no re-tile, so the camera stays still while drawing
  });

  it("panes in a Board are never tiled", () => {
    const nodes = [frame("b", "Board", 0, true), pane("t1", "b", 40), pane("t2", "b", 420)];
    expect(frameFocusLayout(nodes, "b", { width: 1200, height: 700 })).toBeNull();
    expect(liveSplitRows(nodes, "b")).toEqual([]);
    expect(frameGridLayout(nodes, { width: 1200, height: 700 })!.boxes.get("t2")).toEqual({ x: 420, y: 100, width: 300, height: 200 });
  });

  it("a member dropped past the Board's box stays in it, but can move to another Space", () => {
    const s = { ...shape("r", 100, 100) };
    const member = { ...s, data: { ...s.data, frameId: "b" } };
    const nodes = [frame("b", "Board", 0, true), frame("s", "Space 1", 900), member];
    expect(membershipChangesForDrop(nodes, [{ ...member, position: { x: -500, y: 100 } }])).toEqual([]);
    expect(membershipChangesForDrop(nodes, [{ ...member, position: { x: 1000, y: 100 } }])).toEqual([{ nodeId: "r", from: "b", to: "s" }]);
  });

  it("the camera frames drawings past the Board's edge", () => {
    const s = shape("r", -200, 20);
    const nodes = [frame("b", "Board", 0, true), { ...s, data: { ...s.data, frameId: "b" } }];
    expect(untiledFrameBounds(nodes, nodes[0])).toEqual({ x: -200, y: 0, width: 1000, height: 600 });
  });
});

it("stays a Board, with its drawings, after save and reload", () => {
  const s = shape("r", 10, 60);
  const saved = toCanvasSnapshot({ id: "c", rootDir: "/r", nodes: [frame("b", "Board", 0, true), { ...s, data: { ...s.data, frameId: "b" } }, frame("p", "Space 1", 900)], edges: [], noteContent: new Map() });
  const decoded = decodeCanvasSnapshot(JSON.parse(JSON.stringify(saved)));
  if (!decoded.ok) throw new Error(decoded.error);
  const nodes = decoded.snapshot.nodes.map((r) => recordToNode(r, "/r", null));
  expect(nodes.map(isBoardFrame)).toEqual([true, false, false]);
  expect(frameIdOf(nodes[1])).toBe("b");
});
