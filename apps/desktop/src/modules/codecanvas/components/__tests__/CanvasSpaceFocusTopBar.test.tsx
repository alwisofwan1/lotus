import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasControlCluster } from "../CanvasControlCluster";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { canvasSpaceFocusSlot } from "../../services/canvas-space-focus-slot";

const chip = (n: number) => ({
  frameId: `f${n}`, index: n, label: String(n), name: `Space ${n}`, status: "idle" as const, tone: "idle" as const, needsYou: false, color: "#9F95EC",
});
const frameSwitcher = { chips: [chip(1), chip(2)], overflow: [], onGoToFrame: vi.fn(), onCreateFrame: vi.fn(), activeFrameId: "f2" };
const nav = {
  projects: [],
  activeProjectId: null,
  fallbackName: "/repo",
  onSelectProject: vi.fn(),
  onOpenCanvases: vi.fn(),
  onOpenSettings: vi.fn(),
  onNewProject: vi.fn(),
  onCloseProject: vi.fn(),
  onToggleDock: vi.fn(),
  onToggleFrameOverview: vi.fn(),
};

const focus = (frameId: string) => act(() => canvasSpaceFocusStore.enter("c1", frameId, { x: 0, y: 0, zoom: 0.4 }));

afterEach(() => {
  act(() => canvasSpaceFocusStore.clear());
});

describe("Top Bar in Space Focus", () => {
  it("on the board: no focus ring, the Overview button, no Focus slot", () => {
    render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    expect(document.querySelector('[data-space-focus="true"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Overview of all Spaces" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back to board" })).toBeNull();
    expect(screen.queryByTestId("space-focus-slot")).toBeNull();
    expect(canvasSpaceFocusSlot.get()).toBeNull();
  });

  it("in Focus: the focused pill is marked, the Overview button becomes Back to board", () => {
    render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    focus("f2");
    expect(screen.getByRole("button", { name: /^Space 2/ })).toHaveAttribute("data-space-focus", "true");
    expect(screen.getByRole("button", { name: /^Space 1/ })).not.toHaveAttribute("data-space-focus");
    expect(screen.queryByRole("button", { name: "Overview of all Spaces" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to board" })).toBeInTheDocument();
  });

  it("Back to board leaves Focus through the one exit path", () => {
    const exit = vi.fn(() => canvasSpaceFocusStore.clear());
    const off = canvasSpaceFocusStore.onExit(exit);
    render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    focus("f1");
    fireEvent.click(screen.getByRole("button", { name: "Back to board" }));
    off();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    expect(screen.getByRole("button", { name: "Overview of all Spaces" })).toBeInTheDocument();
  });

  it("the Focus slot sits left of the Dock only while focused, and is published for portals", () => {
    const { container } = render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    focus("f1");
    const end = container.querySelector(".canvas-cc-end") as HTMLElement;
    const slot = within(end).getByTestId("space-focus-slot");
    expect(within(slot.nextElementSibling as HTMLElement).getByRole("button", { name: /Dock/ })).toBeInTheDocument();
    expect(canvasSpaceFocusSlot.get()).toBe(slot);
    act(() => canvasSpaceFocusStore.clear());
    expect(screen.queryByTestId("space-focus-slot")).toBeNull();
    expect(canvasSpaceFocusSlot.get()).toBeNull();
  });
});
