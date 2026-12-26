import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { noteNode, shapeNode } from "../../services/canvas-node-factory";
import { canvasShapeGroupStore } from "../../services/canvas-shape-group-store";
import { useShapeGroups } from "../useShapeGroups";

const shape = (id: string, groups: string[], selected = true): Node => ({
  ...shapeNode({ id, shape: "rectangle", position: { x: 0, y: 0 }, shapeGroups: groups }), selected,
});
const setup = (nodes: Node[]) => {
  const deps = {
    nodes, patchNodeData: vi.fn(), setSelectedNodes: vi.fn(),
    frame: { canGroup: true, canUngroup: true, group: vi.fn(), ungroup: vi.fn() },
  };
  return { ...deps, ...renderHook((p: typeof deps) => useShapeGroups(p), { initialProps: deps }) };
};
const cmdG = (shiftKey = false) => fireEvent.keyDown(document.body, { key: "g", metaKey: true, shiftKey });
afterEach(() => { document.body.innerHTML = ""; });

describe("useShapeGroups", () => {
  it("groups and ungroups drawn shapes without touching a Space", () => {
    const loose = setup([shape("a", []), shape("b", [])]);
    cmdG(true);
    cmdG();
    const [[, first], [, second]] = loose.patchNodeData.mock.calls;
    expect(first).toEqual(second);
    expect(first.shapeGroups).toHaveLength(1);
    loose.unmount();
    const grouped = setup([shape("a", ["g"]), shape("b", ["g"])]);
    cmdG(true);
    expect(grouped.patchNodeData.mock.calls).toEqual([["a", { shapeGroups: undefined }], ["b", { shapeGroups: undefined }]]);
    for (const d of [loose, grouped]) { expect(d.frame.group).not.toHaveBeenCalled(); expect(d.frame.ungroup).not.toHaveBeenCalled(); }
  });

  it("still makes a Space when another node is in the selection", () => {
    const d = setup([shape("a", []), { ...noteNode("n", { x: 0, y: 0 }, ""), selected: true }]);
    cmdG();
    expect(d.frame.group).toHaveBeenCalledTimes(1);
    expect(d.patchNodeData).not.toHaveBeenCalled();
  });

  it("leaves the key alone while typing, and when there is nothing to group", () => {
    const d = setup([shape("a", []), shape("b", [])]);
    const input = document.body.appendChild(document.createElement("textarea"));
    expect(fireEvent.keyDown(input, { key: "g", metaKey: true })).toBe(true);
    expect(d.patchNodeData).not.toHaveBeenCalled();
    expect(cmdG()).toBe(false); // swallowed: it did something
    d.unmount();
    setup([shape("a", [])]);
    expect(cmdG()).toBe(true);
  });

  it("goes in with a double-click and out with Escape", () => {
    const d = setup([shape("a", ["g"]), shape("b", ["g"])]);
    expect(canvasShapeGroupStore.isBoxed("a")).toBe(true);
    const el = document.body.appendChild(document.createElement("div"));
    el.className = "react-flow__node-shape";
    el.setAttribute("data-id", "a");
    act(() => { fireEvent.doubleClick(el); });
    expect(canvasShapeGroupStore.entered()).toBe("g");
    expect(d.setSelectedNodes).toHaveBeenLastCalledWith(new Set(["a"]));
    act(() => { fireEvent.keyDown(document.body, { key: "Escape" }); });
    expect(canvasShapeGroupStore.entered()).toBeNull();
    expect(d.setSelectedNodes).toHaveBeenLastCalledWith(new Set(["a", "b"]));
  });
});
