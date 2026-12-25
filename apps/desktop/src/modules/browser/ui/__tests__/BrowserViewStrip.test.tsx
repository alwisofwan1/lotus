import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_VIEW } from "../../domain/view";
import { BrowserViewStrip } from "../BrowserViewStrip";

function strip(props: Partial<React.ComponentProps<typeof BrowserViewStrip>> = {}) {
  const onView = vi.fn();
  const onDone = vi.fn();
  render(<BrowserViewStrip view={DEFAULT_VIEW} onView={onView} onDone={onDone} {...props} />);
  return { onView, onDone };
}

describe("BrowserViewStrip", () => {
  it("switches the viewport to Mobile, and names only the picked one", () => {
    const { onView } = strip();
    expect(screen.getByRole("radio", { name: /Auto/ })).toHaveTextContent("Auto");
    expect(screen.getByRole("radio", { name: /Mobile/ })).toHaveTextContent("");
    fireEvent.click(screen.getByRole("radio", { name: /Mobile/ }));
    expect(onView).toHaveBeenCalledWith({ mode: "mobile", rotated: false, zoom: 1 });
  });

  it("stays open after a change, so the next click sees the live page", () => {
    const { onView, onDone } = strip();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(onView).toHaveBeenCalledWith({ mode: "auto", rotated: false, zoom: 1.1 });
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("toolbar", { name: "View" })).toBeInTheDocument();
  });

  it("offers Rotate and Fit only for a device", () => {
    strip({ view: { mode: "tablet", rotated: false, zoom: 1 } });
    expect(screen.getByRole("button", { name: "Rotate" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Actual size" })).toHaveTextContent("Fit");
  });

  it("disables Make this home and Open outside when not offered", () => {
    const makeHome = vi.fn();
    strip({ onMakeHome: makeHome });
    expect(screen.getByRole("button", { name: "Open in default browser" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Make this home" }));
    expect(makeHome).toHaveBeenCalledOnce();
  });

  it("opens the inspector, with the keys this platform uses", () => {
    const onInspect = vi.fn();
    strip({ onInspect, inspectKeys: "Ctrl+Shift+I" });
    const inspect = screen.getByRole("button", { name: "Inspect element" });
    expect(inspect).toHaveAttribute("title", "Inspect element · Ctrl+Shift+I");
    fireEvent.click(inspect);
    expect(onInspect).toHaveBeenCalledTimes(1);
  });

  it("disables Inspect when there is no page", () => {
    strip();
    expect(screen.getByRole("button", { name: "Inspect element" })).toBeDisabled();
  });

  it("shows Open beside only in a Code pane, and off without a page", () => {
    strip();
    expect(screen.queryByRole("button", { name: "Open beside" })).toBeNull();
  });

  it("opens the page beside when a Code pane offers it", () => {
    const onOpenBeside = vi.fn();
    const { unmount } = render(<BrowserViewStrip view={DEFAULT_VIEW} onView={vi.fn()} onDone={vi.fn()} onOpenBeside={null} />);
    expect(screen.getByRole("button", { name: "Open beside" })).toBeDisabled();
    unmount();
    strip({ onOpenBeside });
    fireEvent.click(screen.getByRole("button", { name: "Open beside" }));
    expect(onOpenBeside).toHaveBeenCalledOnce();
  });

  it("opens all sizes, and not without a page", () => {
    const onAllSizes = vi.fn();
    strip({ onAllSizes });
    fireEvent.click(screen.getByRole("button", { name: "All sizes" }));
    expect(onAllSizes).toHaveBeenCalledOnce();
    cleanup();
    strip();
    expect(screen.getByRole("button", { name: "All sizes" })).toBeDisabled();
  });

  it("ends on Done and on Escape", () => {
    const { onDone } = strip();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("focuses the picked viewport when it opens", () => {
    strip({ view: { mode: "desktop", rotated: false, zoom: 1 } });
    expect(screen.getByRole("radio", { name: /Desktop/ })).toHaveFocus();
  });
});
