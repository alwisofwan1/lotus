import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserAgentAsk, BrowserAgentState, BrowserAgentStatus } from "@/lib/tauri/browser-preview";

const askListeners: ((ask: BrowserAgentAsk) => void)[] = [];
const navigateListeners: ((go: { label: string; url: string }) => void)[] = [];
const statusListeners: ((status: BrowserAgentStatus) => void)[] = [];
const doneListeners: ((done: { id: string; label: string }) => void)[] = [];
let state: BrowserAgentState;
const bind = vi.fn(async () => {});
// Lotus keeps the pause: the next state read says so.
const pause = vi.fn(async (_slot: string, paused: boolean) => {
  state = { ...state, paused };
});
const answer = vi.fn(async () => true);
const allowHere = vi.fn(async () => null);
const trust = vi.fn(async (site: string) => void site);

vi.mock("@/lib/tauri/browser-preview", () => ({
  browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
  bindBrowserAgent: (...args: unknown[]) => bind(...(args as [])),
  getBrowserAgentState: vi.fn(async () => state),
  pauseBrowserAgent: (slot: string, paused: boolean) => pause(slot, paused),
  answerBrowserAgent: (...args: unknown[]) => answer(...(args as [])),
  setBrowserReadGrant: (...args: unknown[]) => allowHere(...(args as [])),
  listenBrowserAgentAsk: vi.fn(async (fn: (ask: BrowserAgentAsk) => void) => {
    askListeners.push(fn);
    return () => {};
  }),
  listenBrowserAgentAskDone: vi.fn(async (fn: (done: { id: string; label: string }) => void) => {
    doneListeners.push(fn);
    return () => {};
  }),
  listenBrowserReadGrant: vi.fn(async () => () => {}),
  listenBrowserReading: vi.fn(async () => () => {}),
  listenBrowserAgentNavigate: vi.fn(async (fn: (go: { label: string; url: string }) => void) => {
    navigateListeners.push(fn);
    return () => {};
  }),
  listenBrowserAgentStatus: vi.fn(async (fn: (status: BrowserAgentStatus) => void) => {
    statusListeners.push(fn);
    return () => {};
  }),
}));
vi.mock("@/lib/browser-agent-settings", () => ({ trustBrowserSite: (site: string) => trust(site) }));

import { resetPageEventsForTest } from "../../native/page-events";
import { BrowserAgentAskBar, BrowserAgentChip, BrowserAgentEye, useBrowserAgent } from "../BrowserAgentControl";

const reader = { kind: "chat" as const, id: "chat-1" };
function Bar() {
  const agent = useBrowserAgent("chat-1", reader, true, "Claude", "http://localhost:3000/");
  return (
    <>
      <BrowserAgentEye agent={agent} reader={reader} ready />
      <BrowserAgentAskBar agent={agent} />
    </>
  );
}

const go = vi.fn();
/** A browser with nothing open yet: no eye, but the agent may already open a page in it. */
function Empty() {
  const agent = useBrowserAgent("chat-1", reader, false, "Claude", null, go);
  return (
    <>
      <BrowserAgentChip doing={agent.doing} />
      <BrowserAgentAskBar agent={agent} />
    </>
  );
}

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
});

const base: BrowserAgentState = { mode: "act", trusted: true, allowedHere: false, paused: false, site: "localhost:3000", asks: [] };
const ask = (over: Partial<BrowserAgentAsk>): BrowserAgentAsk => ({
  id: "q1",
  label: "main--chat-1",
  kind: "site",
  what: "read and act on github.com",
  why: "Not a trusted site.",
  site: "github.com",
  agent: "Claude",
  ...over,
});

beforeEach(() => {
  resetPageEventsForTest();
  askListeners.length = 0;
  doneListeners.length = 0;
  navigateListeners.length = 0;
  statusListeners.length = 0;
  go.mockClear();
  state = { ...base };
  for (const fn of [bind, pause, answer, allowHere, trust]) fn.mockClear();
});

describe("the agent in the browser bar", () => {
  it("binds the browser to the chat's agent with no click", async () => {
    render(<Bar />);
    await flush();
    expect(bind).toHaveBeenCalledWith("chat-1", reader, "Claude", false, null);
  });

  it("on a trusted site the eye is on, and a click pauses the agent", async () => {
    render(<Bar />);
    await flush();
    const eye = screen.getByRole("button", { name: "Pause the agent in this browser" });
    expect(eye.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(eye);
    expect(pause).toHaveBeenCalledWith("chat-1", true);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Resume the agent in this browser" }));
    expect(pause).toHaveBeenLastCalledWith("chat-1", false);
  });

  it("shows no eye when Settings turn agents off", async () => {
    state = { ...base, mode: "off" };
    render(<Bar />);
    await flush();
    expect(screen.queryByRole("button", { name: /agent/i })).toBeNull();
  });

  it("on another site the eye offers Allow here, in a popup on <body>", async () => {
    state = { ...base, trusted: false, site: "github.com" };
    const { container } = render(<Bar />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Let the agent use this site" }));
    const dialog = screen.getByRole("dialog");
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.textContent).toContain("github.com");
    expect(dialog.textContent).toContain("click, type");
    fireEvent.click(screen.getByRole("button", { name: "Allow here" }));
    await flush();
    expect(allowHere).toHaveBeenCalledWith("chat-1", reader);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a site question offers Deny, Trust site and Allow here", async () => {
    render(<Bar />);
    await flush();
    act(() => askListeners.forEach((l) => l(ask({}))));
    const strip = screen.getByRole("alertdialog");
    expect(strip.textContent).toContain("Claude wants to read and act on github.com");
    expect(document.activeElement?.textContent).toContain("Allow here");
    fireEvent.click(screen.getByRole("button", { name: "Trust site" }));
    await flush();
    expect(trust).toHaveBeenCalledWith("github.com");
    expect(answer).toHaveBeenCalledWith("q1", "here");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a password question allows once only, and Esc denies", async () => {
    render(<Bar />);
    await flush();
    act(() => askListeners.forEach((l) => l(ask({ id: "q2", kind: "sensitive", sensitive: "password", what: "type in the “Password” field" }))));
    const strip = screen.getByRole("alertdialog");
    expect(strip.getAttribute("data-sensitive")).toBe("true");
    expect(screen.queryByRole("button", { name: "Trust site" })).toBeNull();
    expect(screen.getByRole("button", { name: /Allow once/ })).toBeTruthy();
    fireEvent.keyDown(strip, { key: "Escape" });
    expect(answer).toHaveBeenCalledWith("q2", "deny");
  });

  it("a question another window answered, or that timed out, goes away", async () => {
    render(<Bar />);
    await flush();
    act(() => askListeners.forEach((l) => l(ask({}))));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    act(() => doneListeners.forEach((l) => l({ id: "q1", label: "main--chat-1" })));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("ignores questions for another browser", async () => {
    render(<Bar />);
    await flush();
    act(() => askListeners.forEach((l) => l(ask({ label: "main--chat-2" }))));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("binds a browser with nothing open yet, so the agent can open a page in it", async () => {
    render(<Empty />);
    await flush();
    expect(bind).toHaveBeenCalledWith("chat-1", reader, "Claude", false, null);
    expect(screen.queryByRole("button", { name: /agent/i })).toBeNull();
    act(() => navigateListeners.forEach((l) => l({ label: "main--chat-2", url: "http://localhost:3000/" })));
    expect(go).not.toHaveBeenCalled();
    act(() => navigateListeners.forEach((l) => l({ label: "main--chat-1", url: "http://localhost:3000/" })));
    expect(go).toHaveBeenCalledWith("http://localhost:3000/");
  });

  it("an open question offers Deny, Trust site and Allow once", async () => {
    render(<Empty />);
    await flush();
    act(() => askListeners.forEach((l) => l(ask({ id: "q3", kind: "open", what: "open youtube.com", site: "youtube.com" }))));
    expect(screen.getByRole("alertdialog").textContent).toContain("Claude wants to open youtube.com");
    expect(screen.getByRole("button", { name: "Trust site" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Allow once/ }));
    await flush();
    expect(answer).toHaveBeenCalledWith("q3", "here");
  });

  it("shows the agent's chip while it opens, steps or waits, then takes it away", async () => {
    render(<Empty />);
    await flush();
    act(() => statusListeners.forEach((l) => l({ label: "main--chat-1", active: true, agent: "Nami", color: "#6d4fd8", verb: "opening" })));
    expect(screen.getByRole("status").textContent).toBe("Nami · opening");
    act(() => statusListeners.forEach((l) => l({ label: "main--chat-2", active: false })));
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => statusListeners.forEach((l) => l({ label: "main--chat-1", active: false })));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
