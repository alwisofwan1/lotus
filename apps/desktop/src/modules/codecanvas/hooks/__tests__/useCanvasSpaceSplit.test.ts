import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useCanvasSpaceSplit } from "../useCanvasSpaceSplit";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { canvasSpaceSplitStore } from "../../services/canvas-space-split-store";

const SPLIT = { order: ["b", "a"] };

function mount(focusedNodeId: string | null = null) {
  const retileFrameMembers = vi.fn();
  const depsRef = { current: { focusedNodeIdRef: { current: focusedNodeId }, retileFrameMembers } };
  const view = renderHook(() => useCanvasSpaceSplit({ depsRef, glideMs: () => 0 }));
  return { retileFrameMembers, view };
}

afterEach(() => {
  canvasSpaceFocusStore.reset();
  canvasSpaceSplitStore.reset();
});

describe("useCanvasSpaceSplit", () => {
  it("stores the split on the focused Space through the in-box re-tile", () => {
    canvasSpaceFocusStore.enter("canvas", "F", null);
    const { retileFrameMembers } = mount();
    expect(canvasSpaceSplitStore.apply("F", SPLIT)).toBe(true);
    expect(retileFrameMembers).toHaveBeenCalledWith("F", SPLIT);
  });

  it("ignores a split for a Space that is not in Focus", () => {
    canvasSpaceFocusStore.enter("canvas", "F", null);
    const { retileFrameMembers } = mount();
    canvasSpaceSplitStore.apply("G", SPLIT);
    expect(retileFrameMembers).not.toHaveBeenCalled();
  });

  it("pauses the handles and refuses a split while node focus owns the layout", () => {
    canvasSpaceFocusStore.enter("canvas", "F", null);
    const { retileFrameMembers } = mount("a");
    expect(canvasSpaceSplitStore.isPaused()).toBe(true);
    canvasSpaceSplitStore.apply("F", SPLIT);
    expect(retileFrameMembers).not.toHaveBeenCalled();
  });

  it("stops answering once unmounted", () => {
    canvasSpaceFocusStore.enter("canvas", "F", null);
    const { view } = mount();
    view.unmount();
    expect(canvasSpaceSplitStore.apply("F", SPLIT)).toBe(false);
  });
});
