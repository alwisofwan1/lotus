import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CanvasToolRail } from "../CanvasToolRail";
import type { CanvasTool } from "../../services/canvas-tool";

const rail = (activeTool: CanvasTool, onSelectTool = vi.fn()) => {
  const view = render(<CanvasToolRail activeTool={activeTool} onSelectTool={onSelectTool} />);
  return { ...view, onSelectTool };
};

describe("CanvasToolRail", () => {
  it("renders six slots: Select, Hand, Space, Shape, Pen, Text", () => {
    rail("select");
    const labels = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Select", "Hand", "Space", "Shape: Rectangle", "Pen: Draw", "Text"]);
    expect(screen.getByRole("button", { name: "Space" }).getAttribute("title")).toBe("Space — N");
  });

  it("marks the active tool with aria-pressed", () => {
    rail("select");
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /shape/i }).getAttribute("aria-pressed")).toBe("false");
  });

  it("presses the group button when any tool in it is active", () => {
    rail("ellipse");
    const shape = screen.getByRole("button", { name: /shape/i });
    expect(shape.getAttribute("aria-pressed")).toBe("true");
    expect(shape.getAttribute("aria-haspopup")).toBe("menu");
    expect(shape.getAttribute("aria-expanded")).toBe("false");
  });

  it("a first click on an inactive group picks its last-used tool", () => {
    const { onSelectTool } = rail("select");
    fireEvent.click(screen.getByRole("button", { name: /pen/i }));
    expect(onSelectTool).toHaveBeenCalledWith("draw");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a shortcut-driven tool change becomes the group's last-used tool", () => {
    const { rerender, onSelectTool } = rail("select");
    rerender(<CanvasToolRail activeTool="eraser" onSelectTool={onSelectTool} />);
    rerender(<CanvasToolRail activeTool="select" onSelectTool={onSelectTool} />);
    const pen = screen.getByRole("button", { name: "Pen: Eraser" });
    fireEvent.click(pen);
    expect(onSelectTool).toHaveBeenCalledWith("eraser");
  });

  it("a second click on the active group opens the flyout; a pick reports the tool and closes it", () => {
    const { onSelectTool } = rail("rectangle");
    const shape = screen.getByRole("button", { name: /shape/i });
    fireEvent.click(shape);
    expect(onSelectTool).not.toHaveBeenCalled();
    expect(shape.getAttribute("aria-expanded")).toBe("true");
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((i) => i.getAttribute("title"))).toEqual([
      "Rectangle — R", "Diamond — D", "Ellipse — O", "Arrow — A", "Line — L",
    ]);
    expect(screen.getByRole("menuitemradio", { name: "Rectangle" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Arrow" }));
    expect(onSelectTool).toHaveBeenCalledWith("arrow");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes the flyout on Escape and on an outside pointerdown", () => {
    rail("draw");
    const pen = screen.getByRole("button", { name: /pen/i });
    fireEvent.click(pen);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(pen);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
