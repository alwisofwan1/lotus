import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CanvasFrameSwitcher } from "../CanvasFrameSwitcher";
import type { FrameChip } from "../../services/canvas-frame-switcher";

const chip = (n: number, extra: Partial<FrameChip> = {}): FrameChip => ({
  frameId: `f${n}`,
  index: n,
  label: String(n),
  name: `Space ${n}`,
  status: "idle",
  tone: "idle",
  needsYou: false,
  color: "#A8BB72",
  ...extra,
});

describe("CanvasFrameSwitcher — Space pills", () => {
  it("draws one pill per Space with its name and colour, the active one current", () => {
    const onGoToFrame = vi.fn();
    render(<CanvasFrameSwitcher chips={[chip(1), chip(2)]} overflow={[]} activeFrameId="f2" onGoToFrame={onGoToFrame} onCreateFrame={vi.fn()} />);
    const pills = screen.getAllByRole("button", { name: /^Space \d/ });
    expect(pills.map((p) => p.textContent)).toEqual(["Space 1", "Space 2"]);
    expect(pills[1]).toHaveAttribute("aria-current", "true");
    expect(pills[0].style.getPropertyValue("--space-color")).toBe("#A8BB72");
    fireEvent.click(pills[0]);
    expect(onGoToFrame).toHaveBeenCalledWith("f1");
  });

  it("marks a Space that needs you with a ping and says so in words", () => {
    render(<CanvasFrameSwitcher chips={[chip(1, { needsYou: true, tone: "blocked", status: "needs-you" })]} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={vi.fn()} />);
    const pill = screen.getByRole("button", { name: /needs you/ });
    expect(pill).toHaveAttribute("data-needs-you", "true");
    expect(pill.querySelector(".canvas-frame-chip-ping")).not.toBeNull();
  });

  it("folds Spaces past the limit into +N with a menu", () => {
    const onGoToFrame = vi.fn();
    render(<CanvasFrameSwitcher chips={[1, 2, 3, 4].map((n) => chip(n))} overflow={[chip(5)]} onGoToFrame={onGoToFrame} onCreateFrame={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Space 5/ }));
    expect(onGoToFrame).toHaveBeenCalledWith("f5");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers New Space while there is room, and none at the limit", () => {
    const onCreateFrame = vi.fn();
    const { rerender } = render(<CanvasFrameSwitcher chips={[chip(1)]} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={onCreateFrame} />);
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    expect(onCreateFrame).toHaveBeenCalledOnce();
    rerender(<CanvasFrameSwitcher chips={[1, 2, 3, 4].map((n) => chip(n))} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={onCreateFrame} />);
    expect(screen.queryByRole("button", { name: "New Space" })).toBeNull();
  });

  it("ends with the Overview toggle, pressed while it is open", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<CanvasFrameSwitcher chips={[chip(1)]} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={vi.fn()} overview={{ open: false, onToggle }} />);
    fireEvent.click(screen.getByRole("button", { name: "Overview of all Spaces" }));
    expect(onToggle).toHaveBeenCalledOnce();
    rerender(<CanvasFrameSwitcher chips={[chip(1)]} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={vi.fn()} overview={{ open: true, onToggle }} />);
    expect(screen.getByRole("button", { name: "Leave overview" })).toHaveAttribute("aria-pressed", "true");
  });

  it("moves between pills with the arrow keys", () => {
    render(<CanvasFrameSwitcher chips={[chip(1), chip(2)]} overflow={[]} onGoToFrame={vi.fn()} onCreateFrame={vi.fn()} />);
    const [first, second] = screen.getAllByRole("button", { name: /^Space \d/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(second).toHaveFocus();
  });
});
