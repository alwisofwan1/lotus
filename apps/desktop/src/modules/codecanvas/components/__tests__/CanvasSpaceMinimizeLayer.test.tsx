import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { ReactFlowProvider, useStoreApi, type Node } from "@xyflow/react";
import { CanvasSpaceMinimizeLayer } from "../CanvasSpaceMinimizeLayer";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { attachSpaceFocusSlot } from "../../services/canvas-space-focus-slot";
import { canvasSpaceSplitStore } from "../../services/canvas-space-split-store";
import { canvasSpaceMinimizeStore } from "../../services/canvas-space-minimize-store";
import { withFrameSplit, type FrameSplit } from "../../services/canvas-frame-split";

// The animation is DOM work jsdom cannot paint; the state flow is what is under test here.
vi.mock("../../services/canvas-genie", () => ({
  runGenieFade: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../services/space-pane-drag/ghost-flight", () => ({
  flyGhost: vi.fn(() => Promise.resolve()),
}));

const frame: Node = { id: "F", type: "frame", position: { x: 0, y: 0 }, width: 1600, height: 900, data: { title: "Orbit" } };
const pane = (id: string, x: number, title: string): Node => ({
  id,
  type: "terminal",
  position: { x, y: 40 },
  width: 500,
  height: 400,
  data: { frameId: "F", title },
});
const NODES = [frame, pane("a", 0, "Build"), pane("b", 600, "Tests")];

/** Stands in for useCanvasFrameFocus: a split write lands on the Frame, like retileFrameMembers. */
function SplitWriter({ writes }: { writes: FrameSplit[] }) {
  const store = useStoreApi();
  useEffect(
    () =>
      canvasSpaceSplitStore.onApply((frameId, split) => {
        writes.push(split);
        const s = store.getState();
        s.setNodes(withFrameSplit(s.nodes, frameId, split));
      }),
    [store, writes],
  );
  return null;
}

function Harness({ writes }: { writes: FrameSplit[] }) {
  return (
    <ReactFlowProvider initialNodes={NODES}>
      <div ref={attachSpaceFocusSlot} data-testid="slot" />
      <SplitWriter writes={writes} />
      <CanvasSpaceMinimizeLayer />
    </ReactFlowProvider>
  );
}

/** React Flow's node wrappers (the harness draws no <ReactFlow>), which the layer hides in place. */
const wrapperOf = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`);
beforeEach(() => {
  canvasSpaceFocusStore.enter("canvas", "F", null);
  for (const id of ["a", "b"]) {
    const el = document.createElement("div");
    el.className = "react-flow__node";
    el.dataset.id = id;
    document.body.appendChild(el);
  }
});
afterEach(() => {
  document.body.innerHTML = "";
  canvasSpaceFocusStore.reset();
  canvasSpaceSplitStore.reset();
  canvasSpaceMinimizeStore.reset();
  attachSpaceFocusSlot(null);
});

describe("CanvasSpaceMinimizeLayer", () => {
  it("minimizes a pane to a Top Bar thumbnail and restores it on click", async () => {
    const writes: FrameSplit[] = [];
    render(<Harness writes={writes} />);
    expect([...canvasSpaceMinimizeStore.get().minimizable]).toEqual(["a", "b"]);

    await act(async () => {
      canvasSpaceMinimizeStore.request("a");
    });
    expect(writes.at(-1)).toEqual({ order: ["a", "b"], minimized: ["a"] });
    const thumb = await screen.findByRole("button", { name: "Restore Build" });
    expect(screen.getByTestId("slot").contains(thumb)).toBe(true);
    // Hidden in place (never unmounted), by an attribute on its own wrapper; the last pane cannot go too.
    expect(wrapperOf("a")?.hasAttribute("data-space-hidden")).toBe(true);
    expect(wrapperOf("b")?.hasAttribute("data-space-hidden")).toBe(false);
    expect(canvasSpaceMinimizeStore.get().hidden.has("a")).toBe(true);
    expect([...canvasSpaceMinimizeStore.get().minimizable]).toEqual([]);
    // The thumbnail takes no restore while its Genie is still flying in.
    await waitFor(() => expect(thumb.dataset.pending).toBeUndefined());

    await act(async () => {
      fireEvent.click(thumb);
    });
    expect(writes.at(-1)).toEqual({ order: ["a", "b"], minimized: [] });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Restore Build" })).toBeNull());
    await waitFor(() => expect(canvasSpaceMinimizeStore.get().hidden.size).toBe(0));
    expect(wrapperOf("a")?.hasAttribute("data-space-hidden")).toBe(false);
  });

  it("draws nothing and hides nothing when the Space leaves Focus", async () => {
    const writes: FrameSplit[] = [];
    render(<Harness writes={writes} />);
    await act(async () => {
      canvasSpaceMinimizeStore.request("b");
    });
    expect(await screen.findByRole("button", { name: "Restore Tests" })).toBeTruthy();
    act(() => canvasSpaceFocusStore.clear());
    expect(screen.queryByRole("button", { name: "Restore Tests" })).toBeNull();
    expect(wrapperOf("b")?.hasAttribute("data-space-hidden")).toBe(false);
    expect(canvasSpaceMinimizeStore.get().hidden.size).toBe(0);
  });
});
