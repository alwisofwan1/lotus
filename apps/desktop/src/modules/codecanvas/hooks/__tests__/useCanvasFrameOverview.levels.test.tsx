import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasFrameOverview } from "../useCanvasFrameOverview";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";

// Two levels, Space and Overview (mockups/canvas-space-overview-merge.html).
const frame = (id: string, x = 0): Node => ({ id, type: "frame", position: { x, y: 0 }, width: 800, height: 600, data: { title: id } });

beforeEach(() => {
  const pane = document.createElement("div");
  pane.className = "react-flow";
  pane.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1400, bottom: 900, width: 1400, height: 900, toJSON: () => ({}) });
  document.body.appendChild(pane);
});
afterEach(() => {
  canvasFrameOverviewStore.close();
  canvasSpaceFocusStore.reset();
  document.body.innerHTML = "";
});

function setup() {
  const flow = { getViewport: vi.fn(() => ({ x: 5, y: 6, zoom: 1 })), setViewport: vi.fn(async () => true) };
  const hook = renderHook(() =>
    useCanvasFrameOverview({
      flowInstance: flow as never,
      nodes: [frame("a"), frame("b", 3000)],
      statuses: [],
      zoomBounds: { minZoom: 0.1, maxZoom: 2 },
      canvasKey: "c",
      focusFrame: vi.fn(),
    }),
  );
  return { flow, ...hook };
}

describe("Overview ⇄ Space", () => {
  it("leaving the Overview goes back into the Space it was opened from", () => {
    const asked: string[] = [];
    const off = canvasSpaceFocusStore.onRequest((id) => asked.push(id));
    canvasSpaceFocusStore.enter("c", "b", { x: 0, y: 0, zoom: 1 });
    const { result, flow } = setup();
    act(() => result.current.toggle());
    expect(canvasFrameOverviewStore.get().active).toBe(true);
    flow.setViewport.mockClear();
    act(() => result.current.toggle());
    off();
    expect(asked).toEqual(["b"]);
    // No glide back to the old camera: the Space's own fly owns the move.
    expect(flow.setViewport).not.toHaveBeenCalled();
  });

  it("opened from the board, leaving glides back to the old camera as before", () => {
    const asked: string[] = [];
    const off = canvasSpaceFocusStore.onRequest((id) => asked.push(id));
    const { result, flow } = setup();
    act(() => result.current.toggle());
    flow.setViewport.mockClear();
    act(() => result.current.toggle());
    off();
    expect(asked).toEqual([]);
    expect(flow.setViewport).toHaveBeenCalledWith({ x: 5, y: 6, zoom: 1 }, expect.anything());
  });

  it("answers requestToggle (Esc and ⌘↵ in a Space, ⌃0), and stops answering once unmounted", () => {
    const { unmount } = setup();
    act(() => {
      expect(canvasFrameOverviewStore.requestToggle()).toBe(true);
    });
    expect(canvasFrameOverviewStore.get().active).toBe(true);
    act(() => {
      canvasFrameOverviewStore.requestToggle();
    });
    expect(canvasFrameOverviewStore.get().active).toBe(false);
    unmount();
    expect(canvasFrameOverviewStore.requestToggle()).toBe(false);
  });
});
