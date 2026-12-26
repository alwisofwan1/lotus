import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { frameNode, shapeNode } from "../../services/canvas-node-factory";
import { escapeWasHandled } from "../../services/canvas-escape-layer";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { useCanvasShapeTool } from "../useCanvasShapeTool";

const board = frameNode({ id: "b", title: "Board", position: { x: 0, y: 0 }, board: true });
const space = frameNode({ id: "s", title: "Space 1", position: { x: 2000, y: 0 } });
const drawing = (() => { const s = shapeNode({ id: "r", shape: "rectangle", position: { x: 5, y: 5 } }); return { ...s, data: { ...s.data, frameId: "b" } }; })();
const setup = (nodes: Node[] = [board, space], railSetting = false) => {
  const addShapeNode = vi.fn(() => "new");
  const view = renderHook(() => useCanvasShapeTool({ nodes, railSetting, addShapeNode, setSelectedNodes: vi.fn(), patchNodeData: vi.fn() }));
  return { ...view, addShapeNode };
};
const focus = (id: string) => act(() => canvasSpaceFocusStore.enter("c", id, null));
const draw = (r: ReturnType<typeof setup>["result"], kind: "draw" | "rectangle") => act(() => r.current.handleCreateShape(kind, { x: 1, y: 1 }, { w: 9, h: 9 }));

afterEach(() => act(() => canvasSpaceFocusStore.reset()));

describe("useCanvasShapeTool", () => {
  it("shows the rail in a Board even with the setting off, and only there", () => {
    const { result } = setup();
    expect(result.current.showToolRail).toBe(false);
    focus("b");
    expect(result.current).toMatchObject({ showToolRail: true, activeTool: "draw" });
    focus("s");
    expect(result.current).toMatchObject({ showToolRail: false, activeTool: "select" });
  });

  it("the pen stays for the next stroke in a Board; a shape goes back to select", () => {
    const { result, addShapeNode } = setup();
    focus("b");
    draw(result, "draw");
    expect(result.current.activeTool).toBe("draw");
    draw(result, "rectangle");
    expect(result.current.activeTool).toBe("select");
    expect(addShapeNode).toHaveBeenCalledTimes(2);
  });

  it("a click with the pen leaves no dot on an empty Board, and does once something is drawn", () => {
    const click = (r: ReturnType<typeof setup>["result"]) => {
      act(() => r.current.setActiveTool("draw"));
      act(() => r.current.handleCreateShape("draw", { x: 1, y: 1 }, { w: 1, h: 2 }));
    };
    const empty = setup();
    focus("b");
    click(empty.result);
    expect(empty.addShapeNode).not.toHaveBeenCalled();
    expect(empty.result.current.activeTool).toBe("draw");
    empty.unmount();
    const drawn = setup([board, space, drawing]);
    click(drawn.result);
    expect(drawn.addShapeNode).toHaveBeenCalledTimes(1);
  });

  it("outside a Board the pen makes one stroke, as before", () => {
    const { result } = setup([board, space], true);
    act(() => result.current.setActiveTool("draw"));
    draw(result, "draw");
    expect(result.current.activeTool).toBe("select");
  });

  it("a Board that already holds drawings opens with select", () => {
    const { result } = setup([board, space, drawing]);
    focus("b");
    expect(result.current.activeTool).toBe("select");
  });

  it("Escape puts the pen down first; the next Escape is left for Space Focus", () => {
    const { result } = setup();
    focus("b");
    const press = () => { const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true }); act(() => { document.body.dispatchEvent(e); }); return escapeWasHandled(e); };
    expect(press()).toBe(true);
    expect(result.current.activeTool).toBe("select");
    expect(press()).toBe(false);
  });
});
