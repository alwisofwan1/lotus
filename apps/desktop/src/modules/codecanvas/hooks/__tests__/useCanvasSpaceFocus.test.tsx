import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasSpaceFocus } from "../useCanvasSpaceFocus";
import { canvasActiveFrameStore } from "../../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";

const frame = (id: string): Node => ({ id, type: "frame", position: { x: 0, y: 0 }, width: 800, height: 600, data: { title: id } });

function setup(nodes: Node[] = [frame("a"), frame("b")], { boardReady = false }: { boardReady?: boolean } = {}) {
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
  const hook = renderHook((props: { canvasKey: string; boardReady: boolean }) =>
    useCanvasSpaceFocus({ flowInstance: flow as never, canvasKey: props.canvasKey, nodesRef, focusedNodeIdRef, boardReady: props.boardReady, focusFrame }),
  { initialProps: { canvasKey: "c1", boardReady } });
  return { hook, flow, focusFrame, focusedNodeIdRef, nodesRef, board };
}

/** The canvas as the app opens it: the board loads first, then is ready. */
function opened(nodes?: Node[]) {
  const t = setup(nodes, { boardReady: false });
  t.hook.rerender({ canvasKey: "c1", boardReady: true });
  return t;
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
  it("opening the canvas again opens the Space it was left in Focus", () => {
    const first = opened();
    act(() => canvasSpaceFocusStore.request("b"));
    first.hook.unmount(); // closing the canvas is not leaving the Space
    expect(canvasSpaceFocusStore.isActive()).toBe(false);

    const again = opened();
    expect(again.focusFrame).toHaveBeenCalledWith("b");
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");
  });

  it("with no Space remembered, opening the canvas opens the active Space", () => {
    canvasActiveFrameStore.set("c1", "b");
    const t = opened();
    expect(t.focusFrame).toHaveBeenCalledWith("b");
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");
  });

  it("a board that was ready from the start is never pulled into a Space", () => {
    const t = setup(undefined, { boardReady: true });
    expect(t.focusFrame).not.toHaveBeenCalled();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("waits for the board to load, and a canvas without Spaces stays on its board", () => {
    const t = setup(undefined, { boardReady: false });
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    t.hook.rerender({ canvasKey: "c1", boardReady: true });
    expect(canvasSpaceFocusStore.get().frameId).toBe("a");

    act(() => canvasSpaceFocusStore.reset());
    const bare = opened([]);
    expect(bare.focusFrame).not.toHaveBeenCalled();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("opening the Overview keeps the remembered Space for the next open", () => {
    const first = opened();
    act(() => canvasSpaceFocusStore.request("b"));
    act(() => canvasFrameOverviewStore.open({}, null));
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    act(() => canvasFrameOverviewStore.close());
    first.hook.unmount();
    const again = opened();
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");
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
    t.hook.rerender({ canvasKey: "c2", boardReady: false });
    expect(canvasSpaceFocusStore.isActive()).toBe(false);

    t.hook.rerender({ canvasKey: "c1", boardReady: false });
    act(() => canvasSpaceFocusStore.request("b"));
    t.nodesRef.current = [frame("a")];
    t.hook.rerender({ canvasKey: "c1", boardReady: false });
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
