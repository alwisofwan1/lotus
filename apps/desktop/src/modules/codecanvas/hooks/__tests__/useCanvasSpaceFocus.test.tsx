import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasSpaceFocus } from "../useCanvasSpaceFocus";
import { canvasActiveFrameStore } from "../../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";

const frame = (id: string): Node => ({ id, type: "frame", position: { x: 0, y: 0 }, width: 800, height: 600, data: { title: id } });

function setup(nodes: Node[] = [frame("a"), frame("b")]) {
  const board = { x: 10, y: 20, zoom: 0.3 };
  let viewport = board;
  const flow = {
    getViewport: vi.fn(() => viewport),
    setViewport: vi.fn(async (v: typeof viewport) => {
      viewport = v;
      return true;
    }),
  };
  const nodesRef = { current: nodes };
  const focusedNodeIdRef = { current: null as string | null };
  const focusFrame = vi.fn((id: string) => {
    viewport = { x: -100, y: -100, zoom: 1 };
    canvasActiveFrameStore.set("c1", id);
  });
  const hook = renderHook((props: { canvasKey: string }) =>
    useCanvasSpaceFocus({ flowInstance: flow as never, canvasKey: props.canvasKey, nodesRef, focusedNodeIdRef, focusFrame }),
  { initialProps: { canvasKey: "c1" } });
  return { hook, flow, focusFrame, focusedNodeIdRef, nodesRef, board };
}

const esc = (target: EventTarget = window) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
};

beforeEach(() => {
  canvasSpaceFocusStore.reset();
  window.localStorage.clear(); // the canvas remembers the Space it was left in Focus
  canvasActiveFrameStore.reset();
  canvasFrameOverviewStore.close();
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("useCanvasSpaceFocus", () => {
  it("opening the canvas again opens the Space it was left in Focus; leaving Focus forgets it", () => {
    const first = setup();
    act(() => canvasSpaceFocusStore.request("b"));
    first.hook.unmount(); // closing the canvas is not leaving the Space
    expect(canvasSpaceFocusStore.isActive()).toBe(false);

    const again = setup();
    expect(again.focusFrame).toHaveBeenCalledWith("b");
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");

    esc();
    again.hook.unmount();
    const third = setup();
    expect(third.focusFrame).not.toHaveBeenCalled();
  });

  it("a request enters focus, remembers the board camera and flies with focusFrame", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    expect(t.focusFrame).toHaveBeenCalledWith("a");
    expect(canvasSpaceFocusStore.get()).toEqual({ canvasKey: "c1", frameId: "a", returnViewport: t.board });
  });

  it("a request for an unknown Space does nothing", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("zzz"));
    expect(t.focusFrame).not.toHaveBeenCalled();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("switching Spaces while focused follows, and keeps the first board camera", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    act(() => canvasActiveFrameStore.set("c1", "b"));
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");
    act(() => canvasSpaceFocusStore.request("a"));
    expect(canvasSpaceFocusStore.get().returnViewport).toEqual(t.board);
  });

  it("Escape leaves focus and glides back to the board camera", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    esc();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    expect(t.flow.setViewport).toHaveBeenLastCalledWith(t.board, expect.any(Object));
  });

  it("Escape is left alone while a node is focused, or typed in a field or a terminal", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    t.focusedNodeIdRef.current = "m1";
    esc();
    expect(canvasSpaceFocusStore.isActive()).toBe(true);
    t.focusedNodeIdRef.current = null;

    const input = document.body.appendChild(document.createElement("input"));
    esc(input);
    const term = document.body.appendChild(document.createElement("div"));
    term.className = "xterm";
    const inner = term.appendChild(document.createElement("span"));
    esc(inner);
    expect(canvasSpaceFocusStore.isActive()).toBe(true);
  });

  it("opening the Overview ends focus", () => {
    setup();
    act(() => canvasSpaceFocusStore.request("a"));
    act(() => canvasFrameOverviewStore.open({}, null));
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("another canvas and a deleted Space both end focus", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    t.hook.rerender({ canvasKey: "c2" });
    expect(canvasSpaceFocusStore.isActive()).toBe(false);

    t.hook.rerender({ canvasKey: "c1" });
    act(() => canvasSpaceFocusStore.request("b"));
    t.nodesRef.current = [frame("a")];
    t.hook.rerender({ canvasKey: "c1" });
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });
});

describe("useCanvasSpaceFocus exit", () => {
  it("canvasSpaceFocusStore.exit glides back like Esc", () => {
    const t = setup();
    act(() => canvasSpaceFocusStore.request("a"));
    act(() => {
      canvasSpaceFocusStore.exit();
    });
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    expect(t.flow.setViewport).toHaveBeenLastCalledWith(t.board, expect.any(Object));
  });
});
