import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  run: vi.fn(async () => ({})),
}));
vi.mock("../services/morning-summary", async (original) => ({
  ...(await original<typeof import("../services/morning-summary")>()),
  getMorningSummary: api.get,
  saveMorningSummary: api.save,
  runMorningSummaryNow: api.run,
}));

import { LotusBotMorningSection } from "../sections/LotusBotMorningSection";
import { OPEN_AUTOMATION_EVENT, morningStatus, type MorningSummary } from "../services/morning-summary";

const SAVED: MorningSummary = { id: "a1", enabled: true, days: ["mon", "tue", "wed", "thu", "fri"], time: "08:00", prs: true, chats: true, tasks: true, nextRunMs: null, lastRun: null };

beforeEach(() => {
  api.get.mockReset();
  api.save.mockReset().mockImplementation(async (form) => ({ ...SAVED, ...form }));
  api.run.mockClear();
});

describe("Settings › LotusBot › Morning summary (#388)", () => {
  it("makes nothing until the switch is turned on, then saves weekdays at 08:00 with every list", async () => {
    api.get.mockResolvedValue(null);
    render(<LotusBotMorningSection />);
    await act(async () => {});
    expect((screen.getByRole("button", { name: "Weekdays" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "Post a morning summary" }));
    await act(async () => {});
    expect(api.save).toHaveBeenCalledWith({ enabled: true, days: ["mon", "tue", "wed", "thu", "fri"], time: "08:00", prs: true, chats: true, tasks: true });
  });

  it("changes days and lists in place, and runs now or opens the automation", async () => {
    api.get.mockResolvedValue(SAVED);
    render(<LotusBotMorningSection />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Every day" }));
    await act(async () => {});
    expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({ days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }));
    fireEvent.click(screen.getByRole("switch", { name: "Agents waiting for you" }));
    await act(async () => {});
    expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({ chats: false, prs: true }));

    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(api.run).toHaveBeenCalledWith("a1");
    const opened = vi.fn();
    window.addEventListener(OPEN_AUTOMATION_EVENT, (e) => opened((e as CustomEvent).detail));
    fireEvent.click(screen.getByRole("button", { name: "Open in Automations" }));
    expect(opened).toHaveBeenCalledWith({ automationId: "a1" });
  });

  it("says when it runs next and what the last run did", () => {
    const now = new Date(2026, 11, 9, 9, 0).getTime();
    const next = new Date(2026, 11, 10, 8, 0).getTime();
    expect(morningStatus(null, now)).toBe("Off");
    const text = morningStatus({ ...SAVED, nextRunMs: next, lastRun: { status: "skipped", detail: "nothing new since the last brief", atMs: now - 3_600_000 } }, now);
    expect(text).toMatch(/^Next: tomorrow .+ · Last: today .+, nothing new$/);
  });
});
