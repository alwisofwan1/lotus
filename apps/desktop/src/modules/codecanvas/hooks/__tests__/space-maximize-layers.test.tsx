import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasFocusMode } from "../useCanvasFocusMode";
import { useCanvasSpaceFocus } from "../useCanvasSpaceFocus";
import { useCanvasSpaceMaximize } from "../useCanvasSpaceMaximize";
import { useCanvasSpaceSplit } from "../useCanvasSpaceSplit";
import { canvasSpaceSplitStore } from "../../services/canvas-space-split-store";
import { canvasActiveFrameStore } from "../../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { canvasSpaceMaximizeStore } from "../../services/canvas-space-maximize-store";
import type { ArrangeBox } from "../../services/canvas-arrange";

/**
 * The three layers wired the way CanvasPage + useCanvasFrameFocus wire them: node focus (the maximize),
 * Space Focus, and the maximize upkeep, sharing one `focusedNodeIdRef`.
 */
const frame = (id: string, x = 0): Node => ({ id, type: "frame", position: { x, y: 0 }, width: 800, height: 600, data: { title: id } });
const win = (id: string, frameId: string): Node => ({ id, type: "terminal", position: { x: 0, y: 50 }, width: 300, height: 200, data: { frameId } });
const BOUNDS = { minX: 0, minY: 0, width: 800, height: 600 };

function setup() {
  let viewport = { x: 10, y: 20, zoom: 0.3 };
  const flow = {
    getViewport: vi.fn(() => viewport),
    setViewport: vi.fn(async (v: typeof viewport) => {
      viewport = v;
      return true;
    }),
  };
  const initial = [frame("s1"), frame("s2", 3000), win("a", "s1"), win("b", "s1"), win("x", "s2")];
  const nodesRef = { current: initial };
  const focusedNodeIdRef = { current: null as string | null };
  const restoreLayoutSnapshot = vi.fn<(snapshot: Map<string, ArrangeBox>, heroId?: string) => typeof BOUNDS>(() => BOUNDS);
  // A real key press flushes React's discrete render in a microtask BETWEEN two window listeners, so the
  // shared ref can already read "nothing focused" when Space Focus sees the same Escape. Clearing it
  // synchronously here reproduces that worst case. Stable on purpose: a new callback per render would
  // re-register the node-focus listener AFTER Space Focus's and hide the case this guards.
  const onLeaveFocus = () => {
    focusedNodeIdRef.current = null;
  };
  const splitDepsRef = { current: { nodesRef, focusedNodeIdRef, retileFrameMembers: vi.fn() } };
  const focusFrame = vi.fn((id: string) => canvasActiveFrameStore.set("c1", id));
  const hook = renderHook((props: { nodes: Node[] }) => {
    nodesRef.current = props.nodes;
    const focus = useCanvasFocusMode({
      flowInstance: flow as never,
      nodes: props.nodes,
      applyFocusLayout: () => BOUNDS,
      captureLayoutSnapshot: () => new Map([["a", { x: 0, y: 50, width: 300, height: 200 }]]),
      restoreLayoutSnapshot,
      onLeaveFocus,
    });
    focusedNodeIdRef.current = focus.focusedNodeId;
    useCanvasSpaceFocus({ flowInstance: flow as never, canvasKey: "c1", nodesRef, focusedNodeIdRef, boardReady: false, focusFrame });
    useCanvasSpaceMaximize({ canvasKey: "c1", nodes: props.nodes, focusedNodeIdRef, exitFocus: focus.exitFocus });
    useCanvasSpaceSplit({ depsRef: splitDepsRef});
    return focus;
  }, { initialProps: { nodes: initial } });
  const enterSpace = (id = "s1") => act(() => void canvasSpaceFocusStore.request(id));
  const maximize = (id = "a") => act(() => hook.result.current.enterFocus(id));
  return { hook, flow, restoreLayoutSnapshot, enterSpace, maximize, initial };
}

const esc = () =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

beforeEach(() => {
  canvasSpaceFocusStore.reset();
  window.localStorage.clear(); // the canvas remembers the Space it was left in Focus
  canvasSpaceMaximizeStore.reset();
  canvasSpaceSplitStore.reset();
  canvasActiveFrameStore.reset();
  canvasFrameOverviewStore.close();
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("maximize inside Space Focus", () => {
  it("publishes the Space's members as maximizable, and the hero as maximized", () => {
    const t = setup();
    t.enterSpace();
    expect([...canvasSpaceMaximizeStore.get().members].sort()).toEqual(["a", "b"]);
    expect(canvasSpaceMaximizeStore.get().maximizedId).toBeNull();
    t.maximize("a");
    expect(canvasSpaceMaximizeStore.get().maximizedId).toBe("a");
  });

  it("the split grips and dividers step aside while a pane is maximized", () => {
    const t = setup();
    t.enterSpace();
    expect(canvasSpaceSplitStore.isPaused()).toBe(false);
    t.maximize("a");
    expect(canvasSpaceSplitStore.isPaused()).toBe(true);
    esc();
    expect(canvasSpaceSplitStore.isPaused()).toBe(false);
  });

  it("no Space in Focus: no pane is offered the maximize control", () => {
    const t = setup();
    t.maximize("a");
    expect(canvasSpaceMaximizeStore.get().members.size).toBe(0);
    expect(canvasSpaceMaximizeStore.get().maximizedId).toBeNull();
  });

  it("Esc layers: the first un-maximizes and keeps Focus, the second leaves Focus", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    esc();
    expect(t.hook.result.current.focusedNodeId).toBeNull();
    expect(t.restoreLayoutSnapshot).toHaveBeenCalledTimes(1);
    expect(canvasSpaceFocusStore.get().frameId).toBe("s1");
    esc();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("leaving Focus (the Overview opens) un-maximizes without moving the camera", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    t.flow.setViewport.mockClear();
    act(() => canvasFrameOverviewStore.open({}, null));
    expect(t.hook.result.current.focusedNodeId).toBeNull();
    expect(t.restoreLayoutSnapshot).toHaveBeenCalledTimes(1);
    expect(t.flow.setViewport).not.toHaveBeenCalled();
    expect(canvasSpaceMaximizeStore.get().maximizedId).toBeNull();
  });

  it("the Top Bar way out (exit) un-maximizes too", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    act(() => void canvasSpaceFocusStore.exit());
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    expect(t.hook.result.current.focusedNodeId).toBeNull();
    expect(t.restoreLayoutSnapshot).toHaveBeenCalledTimes(1);
  });

  it("switching to another Space un-maximizes", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    act(() => canvasActiveFrameStore.set("c1", "s2"));
    expect(canvasSpaceFocusStore.get().frameId).toBe("s2");
    expect(t.hook.result.current.focusedNodeId).toBeNull();
    expect(t.restoreLayoutSnapshot).toHaveBeenCalledTimes(1);
  });

  it("a pane opening or closing in the maximized Space goes back to the split", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    t.hook.rerender({ nodes: [...t.initial, win("c", "s1")] });
    expect(t.hook.result.current.focusedNodeId).toBeNull();
    expect(t.restoreLayoutSnapshot).toHaveBeenCalledTimes(1);

    t.maximize("a");
    t.hook.rerender({ nodes: t.initial.filter((n) => n.id !== "b") });
    expect(t.hook.result.current.focusedNodeId).toBeNull();
  });

  it("a pane opening in another Space leaves the maximize alone", () => {
    const t = setup();
    t.enterSpace();
    t.maximize("a");
    t.hook.rerender({ nodes: [...t.initial, win("y", "s2")] });
    expect(t.hook.result.current.focusedNodeId).toBe("a");
  });
});
