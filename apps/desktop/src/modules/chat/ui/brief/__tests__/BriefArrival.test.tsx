import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ latest: null as unknown, changed: [] as (() => void)[] }));
vi.mock("@/lib/tauri/runtime", () => ({
  tauriInvoke: vi.fn(async (cmd: string) => (cmd === "lotusbot_latest_brief" ? api.latest : null)),
}));
vi.mock("@/modules/automation/services/automation-api", () => ({
  subscribeToAutomationChanges: (on: () => void) => {
    api.changed.push(on);
    return () => {};
  },
}));
vi.mock("@/lib/link-router", () => ({ openLink: vi.fn(async () => {}) }));

import { AT, BRIEF } from "../../../domain/__tests__/morning-brief.fixture";
import { OPEN_THREAD_EVENT } from "../../timeline/MorningBrief";
import { resetBriefStore } from "../../../runtime/brief-store";
import { BriefArrival } from "../BriefArrival";
import { BriefNavRow } from "../BriefNavRow";

const mount = () => {
  const opened: unknown[] = [];
  window.addEventListener(OPEN_THREAD_EVENT, (e) => opened.push((e as CustomEvent).detail));
  render(<BriefArrival />);
  return { opened };
};

beforeEach(() => {
  resetBriefStore();
  window.localStorage.clear();
  api.latest = { automation: "Morning summary", brief: BRIEF };
  api.changed = [];
});

describe("a new brief arrives over the window (#388, option A)", () => {
  it("lands as a deck, opens as a sheet, and Esc puts it away for good", async () => {
    mount();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Open the Wednesday brief" }));
    expect(screen.getByRole("dialog", { name: "The Wednesday brief" })).toBeTruthy();
    expect(screen.getByText(BRIEF.lead)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open the Wednesday brief" })).toBeNull();
    expect(window.localStorage.getItem("lotus.lotusbot.briefSeenAt")).toBe(String(AT));
  });

  it("shows nothing for a brief already seen, and the next one when Automations change", async () => {
    window.localStorage.setItem("lotus.lotusbot.briefSeenAt", String(AT));
    mount();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /brief/ })).toBeNull();
    api.latest = { automation: "Morning summary", brief: { ...BRIEF, at: AT + 86_400_000 } };
    await act(async () => api.changed.forEach((on) => on()));
    expect(screen.getByRole("button", { name: "Open the Thursday brief" })).toBeTruthy();
  });

  it("× puts it away; the sheet opens a chat in place or hands over to LotusBot", async () => {
    const { opened } = mount();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Open the Wednesday brief" }));
    fireEvent.click(screen.getByText(/Orbit · Ship the migration/));
    expect(opened).toEqual([{ threadId: "t1" }]);
    expect(screen.queryByRole("dialog")).toBeNull();

    api.latest = { automation: "Morning summary", brief: { ...BRIEF, at: AT + 1 } };
    await act(async () => api.changed.forEach((on) => on()));
    fireEvent.click(screen.getByRole("button", { name: "Open the Wednesday brief" }));
    fireEvent.click(screen.getByRole("button", { name: "Talk about it in LotusBot →" }));
    // No thread named: LotusBot itself.
    expect(opened.at(-1)).toEqual({});

    api.latest = { automation: "Morning summary", brief: { ...BRIEF, at: AT + 2 } };
    await act(async () => api.changed.forEach((on) => on()));
    fireEvent.click(screen.getByRole("button", { name: "Put the brief away" }));
    expect(screen.queryByRole("button", { name: /Open the/ })).toBeNull();
  });

  it("drops a reply that is not a brief", async () => {
    api.latest = { automation: "Morning summary", brief: { version: 9 } };
    mount();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /brief/ })).toBeNull();
  });

  it("opens again from the rail row on the day it came, and the row is gone the next day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT + 3_600_000);
    window.localStorage.setItem("lotus.lotusbot.briefSeenAt", String(AT));
    render(
      <>
        <BriefArrival />
        <BriefNavRow />
      </>,
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Open the Wednesday brief" })).toBeNull();
    fireEvent.click(screen.getByTitle("Open the Wednesday brief"));
    expect(screen.getByRole("dialog", { name: "The Wednesday brief" })).toBeTruthy();
    expect(screen.getByText("2 new")).toBeTruthy();
    vi.useRealTimers();
  });

  it("shows no rail row for an older brief", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT + 2 * 86_400_000);
    render(<BriefNavRow />);
    await act(async () => {});
    expect(screen.queryByTitle(/brief/)).toBeNull();
    vi.useRealTimers();
  });
});
