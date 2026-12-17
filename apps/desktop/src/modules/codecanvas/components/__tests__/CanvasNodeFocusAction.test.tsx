import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { CanvasNodeFocusAction } from "../nodes/CanvasNodeFocusAction";
import { canvasSpaceMaximizeStore } from "../../services/canvas-space-maximize-store";

// The node id comes from ReactFlow's node wrapper; outside one it is null, like the plain cases above.
let nodeId: string | null = null;
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  useNodeId: () => nodeId,
}));

describe("CanvasNodeFocusAction", () => {
  it("renders a labelled Focus button and fires onFocus", () => {
    const onFocus = vi.fn();
    render(<CanvasNodeFocusAction onFocus={onFocus} />);
    const btn = screen.getByRole("button", { name: "Focus" });
    fireEvent.click(btn);
    expect(onFocus).toHaveBeenCalledOnce();
  });

  it("defaults to the persona action chrome but accepts a per-node className", () => {
    const { rerender } = render(<CanvasNodeFocusAction onFocus={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Focus" }).className).toContain("canvas-persona-action--focus");
    rerender(<CanvasNodeFocusAction onFocus={vi.fn()} className="cth-action cth-action--focus" />);
    expect(screen.getByRole("button", { name: "Focus" }).className).toBe("cth-action cth-action--focus");
  });

  it("stops propagation so the click never drags the node or reaches the canvas", () => {
    const onFocus = vi.fn();
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <CanvasNodeFocusAction onFocus={onFocus} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    expect(onFocus).toHaveBeenCalledOnce();
    expect(parentClick).not.toHaveBeenCalled();
  });

  describe("inside Space Focus", () => {
    afterEach(() => {
      nodeId = null;
      canvasSpaceMaximizeStore.reset();
    });

    it("reads Maximize on a member of the Space in Focus, Restore on the maximized one", () => {
      canvasSpaceMaximizeStore.set({ spaceFrameId: "s1", members: new Set(["a", "b"]), maximizedId: "a" });
      nodeId = "a";
      const { unmount } = render(<CanvasNodeFocusAction onFocus={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Restore" }).getAttribute("aria-pressed")).toBe("true");
      unmount();
      nodeId = "b";
      const second = render(<CanvasNodeFocusAction onFocus={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Maximize" }).getAttribute("aria-pressed")).toBe("false");
      second.unmount();
      // Not in the Space in Focus: the ordinary focus action.
      nodeId = "x";
      render(<CanvasNodeFocusAction onFocus={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Focus" })).toBeTruthy();
    });

    it("no Space in Focus: every pane keeps the ordinary focus action", () => {
      nodeId = "a";
      render(<CanvasNodeFocusAction onFocus={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Focus" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Maximize" })).toBeNull();
    });
  });
});
