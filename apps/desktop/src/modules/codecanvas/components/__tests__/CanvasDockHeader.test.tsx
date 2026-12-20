import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CanvasDockHeader } from "../CanvasDockHeader";
import type { CanvasDockApp } from "../../hooks/useCanvasDock";

function renderHeader(app: CanvasDockApp = "inbox", patch: Partial<Parameters<typeof CanvasDockHeader>[0]> = {}) {
  const props = {
    baseId: "d",
    app,
    inboxCount: 0,
    waiting: [],
    wide: false,
    onShow: vi.fn(),
    onToggleWide: vi.fn(),
    onClose: vi.fn(),
    toggleChord: "⌘B",
    widenChord: "⌘\\",
    ...patch,
  };
  const parentKeyDown = vi.fn();
  render(
    <div onKeyDown={parentKeyDown}>
      <CanvasDockHeader {...props} />
    </div>,
  );
  return { props, parentKeyDown };
}

describe("CanvasDockHeader", () => {
  it("is one tablist with a single tab stop on the selected tab", () => {
    renderHeader("tasks");
    expect(screen.getByRole("tablist", { name: "Dock apps" })).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, -1, 0, -1, -1, -1]);
  });

  it("moves and selects with the arrow keys, wrapping at the ends, and Home/End", () => {
    const { props } = renderHeader("inbox");
    const inbox = screen.getByRole("tab", { name: "Inbox" });
    fireEvent.keyDown(inbox, { key: "ArrowRight" });
    expect(props.onShow).toHaveBeenLastCalledWith("fleet");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Agents" }));
    fireEvent.keyDown(inbox, { key: "ArrowLeft" });
    expect(props.onShow).toHaveBeenLastCalledWith("factory");
    fireEvent.keyDown(inbox, { key: "End" });
    expect(props.onShow).toHaveBeenLastCalledWith("factory");
    fireEvent.keyDown(inbox, { key: "Home" });
    expect(props.onShow).toHaveBeenLastCalledWith("inbox");
  });

  it("shows the Inbox count pill only above zero", () => {
    renderHeader("fleet", { inboxCount: 5 });
    expect(screen.getByRole("tab", { name: "Inbox, 5 waiting" })).toHaveTextContent("5");
  });

  it("shows all six apps as tabs; only the selected one shows its name", () => {
    renderHeader("factory");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["Inbox", "Agents", "Tasks", "Code", "Automation", "Factory"]);
    expect(screen.getByRole("tab", { name: "Factory" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Tasks" })).toHaveAttribute("title", "Tasks");
    expect(screen.getByRole("tab", { name: "Factory" })).not.toHaveAttribute("title");
    expect(screen.queryByRole("button", { name: "More Dock apps" })).toBeNull();
  });

  it("marks an inactive app where something waits with a dot, and counts it on the active one", () => {
    const waiting = [{ app: "automation" as const, label: "Automation", count: 4 }];
    renderHeader("inbox", { waiting });
    const automation = screen.getByRole("tab", { name: "Automation, 4 waiting" });
    expect(automation.querySelector(".canvas-dock-tab-dot")).not.toBeNull();
  });

  it("has Widen and Close with their chords in the tooltips", () => {
    const { props } = renderHeader("inbox");
    const widen = screen.getByRole("button", { name: "Widen the Dock" });
    expect(widen).toHaveAttribute("title", "Widen · ⌘\\");
    fireEvent.click(widen);
    expect(props.onToggleWide).toHaveBeenCalledOnce();
    const close = screen.getByRole("button", { name: "Close Dock" });
    expect(close).toHaveAttribute("title", "Close Dock · Esc · ⌘B");
    fireEvent.click(close);
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});
