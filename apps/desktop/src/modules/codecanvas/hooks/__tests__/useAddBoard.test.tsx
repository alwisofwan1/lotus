import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { appendBoardAt, markAsBoard } from "../../services/canvas-board-space";
import { frameNode } from "../../services/canvas-node-factory";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { useAddBoard } from "../useAddBoard";

const space = (id: string): Node => frameNode({ id, title: "Space 1", position: { x: 0, y: 0 } });
const pane: Node = { id: "t", type: "terminal", position: { x: 0, y: 0 }, data: { frameId: "a" } };
let off = () => {};

function setup(initial: Node[]) {
  const requested: string[] = [];
  off = canvasSpaceFocusStore.onRequest((id) => { requested.push(id); canvasSpaceFocusStore.enter("c", id, null); });
  const ref = { current: initial };
  const addBoardFrame = vi.fn((c: { x: number; y: number }, into?: string) => {
    ref.current = into ? markAsBoard(ref.current, into) : appendBoardAt(ref.current, "new", c);
    return into ?? "new";
  });
  const view = renderHook(({ nodes }) => useAddBoard({ nodes, nodesLatestRef: ref, addBoardFrame, spawnCentreRef: { current: null } }), { initialProps: { nodes: initial } });
  const show = (nodes: Node[]) => { ref.current = nodes; view.rerender({ nodes }); };
  return { ...view, ref, requested, addBoardFrame, show };
}
afterEach(() => { off(); canvasSpaceFocusStore.reset(); });

it("opens the new Board, and again once the Frame Grid has moved it", () => {
  const t = setup([space("a"), pane]);
  act(() => t.result.current("a"));
  expect(t.requested).toEqual([]); // the Frame is not on the board yet
  t.show(t.ref.current);
  expect(t.requested).toEqual(["new"]);
  t.show(t.ref.current.map((n) => (n.id === "new" ? { ...n, position: { x: 1300, y: 0 } } : n)));
  expect(t.requested).toEqual(["new", "new"]);
});

it("turns the empty Space into the Board instead of adding one", () => {
  const t = setup([space("a")]);
  act(() => t.result.current("a"));
  expect(t.addBoardFrame).toHaveBeenCalledWith({ x: 0, y: 0 }, "a");
  t.show(t.ref.current);
  expect(t.requested).toEqual(["a"]);
  expect(t.ref.current).toHaveLength(1);
});

it("does not pull the user back after they leave for another Space", () => {
  const t = setup([space("a"), pane]);
  act(() => t.result.current("a"));
  t.show(t.ref.current);
  canvasSpaceFocusStore.enter("c", "a", null);
  t.show(t.ref.current.map((n) => (n.id === "new" ? { ...n, position: { x: 9, y: 9 } } : n)));
  expect(t.requested).toEqual(["new"]);
});
