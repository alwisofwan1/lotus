import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), check: vi.fn() }));
vi.mock("../services/lotusbot-watch", async (original) => ({
  ...(await original<typeof import("../services/lotusbot-watch")>()),
  getLotusBotWatch: api.get,
  saveLotusBotWatch: api.save,
  checkLotusBotWatch: api.check,
}));
vi.mock("@/modules/automation/services/automation-api", () => ({ subscribeToAutomationChanges: () => () => {} }));

import { LotusBotWatchSection } from "../sections/LotusBotWatchSection";
import { DEFAULT_WATCH, watchStatus, type LotusBotWatch } from "../services/lotusbot-watch";

const SAVED: LotusBotWatch = { ...DEFAULT_WATCH, id: "w1", enabled: true, checkedMs: null, problem: null, lastRun: null };
const mount = async () => {
  render(<LotusBotWatchSection />);
  await act(async () => {});
};
const flip = async (name: string) => {
  fireEvent.click(screen.getByRole("switch", { name }));
  await act(async () => {});
};

beforeEach(() => {
  api.get.mockReset().mockResolvedValue(null);
  api.save.mockReset().mockImplementation(async (form) => ({ ...SAVED, ...form }));
  api.check.mockReset().mockResolvedValue({ ...SAVED, problem: "Slack is not connected" });
});

describe("Settings › LotusBot › Slack watch (ADR-0072)", () => {
  it("makes nothing until it is turned on, then changes one thing at a time", async () => {
    await mount();
    expect((screen.getByRole("switch", { name: "Direct messages" }) as HTMLButtonElement).disabled).toBe(true);
    await flip("Watch Slack");
    expect(api.save).toHaveBeenLastCalledWith({ enabled: true, config: { sources: { slack: { mentions: true, dms: true } }, slip: true } });
    await flip("Direct messages");
    await flip("Show a slip in the corner");
    expect(api.save).toHaveBeenLastCalledWith({ enabled: true, config: { sources: { slack: { mentions: true, dms: false } }, slip: false } });
  });

  it("checks now and says what is wrong in plain words", async () => {
    api.get.mockResolvedValue(SAVED);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await act(async () => {});
    expect(screen.getByText("Slack is not connected. Connect it in Connectors.")).toBeTruthy();
  });

  it("puts the switch back when it could not be saved", async () => {
    api.get.mockResolvedValue(SAVED);
    api.save.mockRejectedValue("disk full");
    await mount();
    await flip("Direct messages");
    expect(screen.getByRole("switch", { name: "Direct messages" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Not saved: disk full")).toBeTruthy();
  });

  it("says when it looked and what it told last", () => {
    const now = new Date(2026, 11, 23, 14, 6).getTime();
    expect(watchStatus(null, now)).toBe("Off");
    expect(watchStatus(SAVED, now)).toBe("First check within a minute.");
    const text = watchStatus({ ...SAVED, checkedMs: now - 60_000, lastRun: { status: "succeeded", detail: "2 need you; posted to LotusBot", atMs: now - 60_000 } }, now);
    expect(text).toMatch(/^Checked 1 min ago\. Last: 2 need you, .*05/);
    expect(watchStatus({ ...SAVED, problem: "search.messages: missing_scope" }, now)).toContain("reinstall the app");
  });
});
