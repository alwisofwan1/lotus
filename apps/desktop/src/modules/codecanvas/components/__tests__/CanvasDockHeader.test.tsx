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
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, -1, 0, -1]);
  });

  it("moves and selects with the arrow keys, wrapping at the ends, and Home/End", () => {
    const { props } = renderHeader("inbox");
    const inbox = screen.getByRole("tab", { name: "Inbox" });
    fireEvent.keyDown(inbox, { key: "ArrowRight" });
    expect(props.onShow).toHaveBeenLastCalledWith("fleet");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Agents" }));
    fireEvent.keyDown(inbox, { key: "ArrowLeft" });
    expect(props.onShow).toHaveBeenLastCalledWith("code");
    fireEvent.keyDown(inbox, { key: "End" });
    expect(props.onShow).toHaveBeenLastCalledWith("code");
    fireEvent.keyDown(inbox, { key: "Home" });
    expect(props.onShow).toHaveBeenLastCalledWith("inbox");
  });

  it("shows the Inbox count pill only above zero", () => {
    renderHeader("fleet", { inboxCount: 5 });
    expect(screen.getByRole("tab", { name: "Inbox, 5 waiting" })).toHaveTextContent("5");
  });

  it("puts Automation and Factory behind ⋯; Escape closes only the menu, an outside press closes it too", () => {
    const { props, parentKeyDown } = renderHeader("inbox");
    const more = screen.getByRole("button", { name: "More Dock apps" });
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: /^Automation/ }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: /^Factory/ }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    // The Dock's own Escape (close) never sees it.
    expect(parentKeyDown.mock.calls.some(([event]) => event.key === "Escape")).toBe(false);
    fireEvent.click(more);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Automation/ }));
    expect(props.onShow).toHaveBeenCalledWith("automation");
  });

  it("shows Factory as a fifth, selected tab while it is the shown app", () => {
    renderHeader("factory");
    const tab = screen.getByRole("tab", { name: "Factory" });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(5);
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
