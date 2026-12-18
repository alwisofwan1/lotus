import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasSpaceMinimizeExit } from "../useCanvasSpaceMinimizeExit";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";

const frame = (id: string, minimized?: string[]): Node => ({
  id,
  type: "frame",
  position: { x: 0, y: 0 },
  data: minimized ? { split: { order: ["a", "b"], minimized } } : {},
});
const member = (id: string, frameId: string): Node => ({ id, type: "terminal", position: { x: 0, y: 0 }, data: { frameId } });

function mount(nodes: Node[]) {
  const retileFrameMembers = vi.fn();
  const depsRef = { current: { nodesRef: { current: nodes }, retileFrameMembers } };
  renderHook(() => useCanvasSpaceMinimizeExit({ depsRef, glideMs: () => 0 }));
  return retileFrameMembers;
}

const flushFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

afterEach(() => {
  canvasSpaceFocusStore.reset();
  canvasFrameOverviewStore.close();
});

describe("useCanvasSpaceMinimizeExit", () => {
  it("re-tiles a Space with minimized panes when it leaves Focus, so they show on the board", async () => {
    const retile = mount([frame("F", ["b"]), member("a", "F"), member("b", "F")]);
    canvasSpaceFocusStore.enter("canvas", "F", null);
    canvasSpaceFocusStore.clear();
    await flushFrame();
    expect(retile).toHaveBeenCalledWith("F");
  });

  it("also when Focus moves to another Space", async () => {
    const retile = mount([frame("F", ["b"]), member("a", "F"), member("b", "F"), frame("G")]);
    canvasSpaceFocusStore.enter("canvas", "F", null);
    canvasSpaceFocusStore.follow("G");
    await flushFrame();
    expect(retile).toHaveBeenCalledWith("F");
  });

  it("leaves a Space without minimized panes alone", async () => {
    const retile = mount([frame("F"), member("a", "F"), member("b", "F")]);
    canvasSpaceFocusStore.enter("canvas", "F", null);
    canvasSpaceFocusStore.clear();
    await flushFrame();
    expect(retile).not.toHaveBeenCalled();
  });

  it("into the Overview opened from it: holds the re-tile, skips it when the Overview goes back to the Space", async () => {
    const retile = mount([frame("F", ["b"]), member("a", "F"), member("b", "F")]);
    canvasSpaceFocusStore.enter("canvas", "F", null);
    canvasFrameOverviewStore.open({}, "F", false, "F");
    canvasSpaceFocusStore.clear();
    await flushFrame();
    expect(retile).not.toHaveBeenCalled();
    canvasFrameOverviewStore.close();
    canvasSpaceFocusStore.enter("canvas", "F", null);
    await flushFrame();
    expect(retile).not.toHaveBeenCalled();
  });

  it("re-tiles once the Overview closes somewhere else", async () => {
    const retile = mount([frame("F", ["b"]), member("a", "F"), member("b", "F")]);
    canvasSpaceFocusStore.enter("canvas", "F", null);
    canvasFrameOverviewStore.open({}, "F", false, "F");
    canvasSpaceFocusStore.clear();
    await flushFrame();
    canvasFrameOverviewStore.close();
    await flushFrame();
    expect(retile).toHaveBeenCalledWith("F");
  });
});
