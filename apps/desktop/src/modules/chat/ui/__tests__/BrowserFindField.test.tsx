import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const find = vi.fn();
const clear = vi.fn();
vi.mock("@/lib/tauri/browser-preview", () => ({
  findInEmbeddedBrowserPreview: (...args: unknown[]) => find(...args),
  clearEmbeddedBrowserPreviewFind: (...args: unknown[]) => clear(...args),
}));

import { BrowserFindField, findCountLabel } from "../BrowserFindField";

describe("findCountLabel", () => {
  it("says nothing until there is an answer, then the place or No matches", () => {
    expect(findCountLabel("", { count: 3, index: 0, capped: false })).toBe("");
    expect(findCountLabel("x", null)).toBe("");
    expect(findCountLabel("x", { count: 0, index: -1, capped: false })).toBe("No matches");
    expect(findCountLabel("x", { count: 3, index: 1, capped: false })).toBe("2 of 3");
    expect(findCountLabel("x", { count: 1000, index: 0, capped: true })).toBe("1 of 1000+");
  });
});

describe("BrowserFindField", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    find.mockReset().mockResolvedValue({ count: 3, index: 0, capped: false });
    clear.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  const type = async (value: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Find on page" }), { target: { value } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
  };

  it("opens focused, searches as you type, and shows the place", async () => {
    render(<BrowserFindField slot="s1" pageKey="https://a.test/" focusTurn={1} onClose={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Find on page" })).toHaveFocus();
    await type("set");
    expect(find).toHaveBeenLastCalledWith("set", 0, "s1");
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
  });

  it("moves with Enter and Shift+Enter, and closes on Escape", async () => {
    const onClose = vi.fn();
    render(<BrowserFindField slot="s1" pageKey={null} focusTurn={1} onClose={onClose} />);
    await type("set");
    const input = screen.getByRole("textbox", { name: "Find on page" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(find).toHaveBeenLastCalledWith("set", 1, "s1");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(find).toHaveBeenLastCalledWith("set", -1, "s1");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("searches again on a new page, and takes the marks off when it closes", async () => {
    const { rerender, unmount } = render(<BrowserFindField slot="s1" pageKey="https://a.test/" focusTurn={1} onClose={() => {}} />);
    await type("set");
    find.mockClear();
    rerender(<BrowserFindField slot="s1" pageKey="https://a.test/next" focusTurn={1} onClose={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(find).toHaveBeenCalledWith("set", 0, "s1");
    unmount();
    expect(clear).toHaveBeenCalledWith("s1");
  });
});
