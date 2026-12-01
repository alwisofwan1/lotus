import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserReadGrant, BrowserReadGrantChange } from "@/lib/tauri/browser-preview";

const grantListeners: ((change: BrowserReadGrantChange) => void)[] = [];
const readingListeners: ((reading: { label: string; active: boolean }) => void)[] = [];
const grant: BrowserReadGrant = { label: "main--chat-1", granteeKind: "chat", granteeId: "chat-1", origin: "http://localhost:3000" };
const setGrant = vi.fn(async (_slot: string, reader: unknown) => (reader ? grant : null));
vi.mock("@/lib/tauri/browser-preview", () => ({
  browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
  getBrowserReadGrant: vi.fn(async () => null),
  setBrowserReadGrant: (slot: string, reader: unknown) => setGrant(slot, reader),
  listenBrowserReadGrant: vi.fn(async (fn: (change: BrowserReadGrantChange) => void) => {
    grantListeners.push(fn);
    return () => {};
  }),
  listenBrowserReading: vi.fn(async (fn: (reading: { label: string; active: boolean }) => void) => {
    readingListeners.push(fn);
    return () => {};
  }),
}));

import { BrowserReadEye, BrowserReadNotice, useBrowserRead } from "../BrowserReadControl";

const reader = { kind: "chat" as const, id: "chat-1" };
function Bar() {
  const read = useBrowserRead("chat-1", reader, true);
  return (
    <>
      <BrowserReadEye read={read} reader={reader} here="http://localhost:3000/dashboard" ready />
      <BrowserReadNotice read={read} />
    </>
  );
}

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
});

beforeEach(() => {
  grantListeners.length = 0;
  readingListeners.length = 0;
  setGrant.mockClear();
});

describe("the eye in the browser bar", () => {
  it("asks once, names the site, and allows reading only on Allow", async () => {
    render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent read this page" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("localhost:3000");
    expect(dialog.textContent).toContain("signed in");
    expect(setGrant).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Allow reading" }));
    await flush();
    expect(setGrant).toHaveBeenCalledWith("chat-1", reader);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop agent reading" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the question open and says why when Allow fails", async () => {
    setGrant.mockRejectedValueOnce(new Error("This browser is not open."));
    render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent read this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow reading" }));
    await flush();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("This browser is not open.");
  });

  it("draws the question on <body>, and a click elsewhere closes it", async () => {
    const { container } = render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent read this page" }));
    const dialog = screen.getByRole("dialog");
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the reading dot, and turns off at once without a question", async () => {
    render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent read this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow reading" }));
    await flush();
    act(() => readingListeners.forEach((fn) => fn({ label: "win--chat-1", active: true })));
    expect(screen.getByRole("button", { name: "Stop agent reading" }).hasAttribute("data-reading")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stop agent reading" }));
    await flush();
    expect(setGrant).toHaveBeenLastCalledWith("chat-1", null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Let the agent read this page" })).toBeTruthy();
  });

  it("says so when another site turned reading off, and offers that site", async () => {
    render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent read this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow reading" }));
    await flush();
    act(() => grantListeners.forEach((fn) => fn({ label: "win--other", allowed: false, reason: "other-site", origin: "https://x.test" })));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => grantListeners.forEach((fn) => fn({ label: "win--chat-1", allowed: false, reason: "other-site", origin: "https://github.com" })));
    expect(screen.getByRole("status").textContent).toContain("different site");
    fireEvent.click(screen.getByRole("button", { name: "Allow for github.com" }));
    await flush();
    expect(setGrant).toHaveBeenLastCalledWith("chat-1", reader);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
