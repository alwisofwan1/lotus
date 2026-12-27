import { act, fireEvent, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { frameNode, shapeNode } from "../../services/canvas-node-factory";
import { useShapeEditing } from "../useShapeEditing";

const board = frameNode({ id: "b", title: "Board", position: { x: 0, y: 0 }, board: true });
const box = (id: string, x: number, selected = true): Node => {
  const n = shapeNode({ id, shape: "rectangle", position: { x, y: 10 }, text: id, size: { w: 100, h: 60 } });
  return { ...n, selected, data: { ...n.data, frameId: "b" } };
};
const wire: Edge = { id: "w", source: "one", target: "two" };
const outside: Edge = { id: "o", source: "one", target: "far" };

function setup(nodes: Node[] = [board, box("one", 0), box("two", 200), box("far", 500, false)], boardId: string | null = "b") {
  const deps = {
    nodes, edges: [wire, outside], boardId, flowInstance: null,
    addShapeNodes: vi.fn<(n: Node[]) => void>(), appendDispatch: vi.fn<(n: Node[], e: Edge[]) => void>(), setSelectedNodes: vi.fn<(ids: Set<string>) => void>(),
    onNodesChange: vi.fn(), removeNode: vi.fn(), reorder: vi.fn(),
  };
  const view = renderHook((props: typeof deps) => useShapeEditing(props), { initialProps: deps });
  return { ...deps, ...view };
}
const press = (key: string, more: KeyboardEventInit = {}, target: Element = document.body) => fireEvent.keyDown(target, { key, ...more });
const cmd = { metaKey: true };
const paste = (text: string) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files: [], getData: () => text } });
  act(() => { document.body.dispatchEvent(event); });
};

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => {}) } });
});

describe("useShapeEditing", () => {
  it("duplicates the shapes with the wire between them, and leaves the copies selected", () => {
    const d = setup();
    press("d", cmd);
    const made = d.addShapeNodes.mock.calls[0][0];
    expect(made.map((n) => [n.position.x, n.data.frameId])).toEqual([[24, "b"], [224, "b"]]);
    const wires = d.appendDispatch.mock.calls[0][1];
    expect(wires).toHaveLength(1);
    expect(wires[0]).toMatchObject({ source: made[0].id, target: made[1].id });
    expect(d.setSelectedNodes).toHaveBeenCalledWith(new Set(made.map((n) => n.id)));
  });

  it("pastes what was copied, each time a step further, and not once something else is on the clipboard", () => {
    const d = setup();
    press("c", cmd);
    paste("one\ntwo");
    paste("one\ntwo");
    paste("a line from an editor");
    expect(d.addShapeNodes.mock.calls.map(([made]) => made[0].position.x)).toEqual([24, 48]);
  });

  it("pastes from the key alone when the web view sends no paste event", () => {
    vi.useFakeTimers();
    const d = setup();
    press("c", cmd);
    press("v", cmd);
    act(() => { vi.advanceTimersByTime(200); });
    expect(d.addShapeNodes).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("selects all of the Board, cuts, moves by one or ten, and restacks", () => {
    const d = setup();
    press("a", cmd);
    expect(d.setSelectedNodes).toHaveBeenCalledWith(new Set(["one", "two", "far"]));
    press("x", cmd);
    expect(d.removeNode.mock.calls.flat()).toEqual(["one", "two"]);
    press("ArrowRight");
    press("ArrowUp", { shiftKey: true });
    expect(d.onNodesChange.mock.calls.map(([c]) => c[0].position)).toEqual([{ x: 1, y: 10 }, { x: 0, y: 0 }]);
    press("[");
    expect(d.reorder).toHaveBeenCalledWith(["one", "two"], "back");
  });

  it("leaves the keys alone while typing, and outside a Board", () => {
    const d = setup();
    const input = document.body.appendChild(document.createElement("textarea"));
    press("d", cmd, input);
    press("ArrowLeft", {}, input);
    input.remove();
    const compare = document.body.appendChild(document.createElement("div"));
    compare.dataset.ownArrows = "";
    press("ArrowLeft");
    compare.remove();
    d.unmount();
    const off = setup(undefined, null);
    press("d", cmd);
    expect([d, off].flatMap((x) => [...x.addShapeNodes.mock.calls, ...x.onNodesChange.mock.calls])).toEqual([]);
  });
});
