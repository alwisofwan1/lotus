import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rust = vi.hoisted(() => ({ outcomes: {} as Record<string, Record<string, unknown>>, acts: [] as { signal: string; act: Record<string, unknown> }[], fail: null as string | null, latest: null as unknown, changed: new Set<() => void>() }));
vi.mock("@/lib/tauri/runtime", () => ({
  isTauri: () => false,
  // As StoryDesk does it: a promise sets a reminder, a skip or "forget" ends it.
  tauriInvoke: vi.fn(async (cmd: string, args?: { signal: string; act: Record<string, unknown> & { type: string } }) => {
    if (cmd === "lotusbot_story_outcomes") return rust.outcomes;
    if (cmd === "lotusbot_story_projects") return [{ id: "w1", name: "Orbit" }];
    if (cmd === "lotusbot_latest_story") return rust.latest;
    if (cmd !== "lotusbot_story_act" || !args) return null;
    if (rust.fail) throw new Error(rust.fail);
    const { signal, act: what } = args;
    rust.acts.push({ signal, act: what });
    const now = { ...rust.outcomes[signal] };
    if (what.type === "remind") now.remind = { atMs: what.atMs, state: "waiting", wroteMs: null };
    else if (what.type === "forget") now.remind = { ...(now.remind as object), state: "cancelled" };
    else now[what.type] = what;
    if (what.type === "reply" && what.remindAt) now.remind = { atMs: what.remindAt, state: "waiting", wroteMs: null };
    rust.outcomes = { ...rust.outcomes, [signal]: now };
    return rust.outcomes;
  }),
}));
vi.mock("../../../runtime/chat-runtime-client", async (original) => ({
  ...(await original<typeof import("../../../runtime/chat-runtime-client")>()),
  getLotusBotSoul: async () => ({ soul: { name: "Nara", avatar: null, body: "" } }),
}));
vi.mock("@/modules/automation/services/automation-api", () => ({
  subscribeToAutomationChanges: (load: () => void) => {
    rust.changed.add(load);
    return () => rust.changed.delete(load);
  },
}));
vi.mock("@/lib/link-router", () => ({ openLink: vi.fn(async () => {}) }));

import { fieldTime } from "../../../domain/story/remind";
import { storySchema, type Story } from "../../../domain/story/story";
import { resetBriefStore } from "../../../runtime/brief-store";
import { resetStoryStore } from "../../../runtime/story-store";
import { StoryArrival } from "../StoryArrival";
import { StoryCard } from "../StoryCard";

const MINUTE = 60_000;
const NOW = new Date(2026, 11, 23, 14, 5).getTime();
const HALF_PAST_TWO = NOW + 25 * MINUTE;
const RAW = JSON.parse(readFileSync(path.resolve(process.cwd(), "src-tauri/crates/lotus-automation/tests/fixtures/story.json"), "utf8"));
/** The story of the shared file, told at five past two here, whatever zone the test runs in. */
const FIRST: Story = (() => {
  const story = storySchema.parse(RAW);
  const [deadline, reply] = story.parts[0].blocks;
  if (deadline.type === "deadline") Object.assign(deadline, { fromMs: NOW - 5 * MINUTE, dueMs: NOW + 55 * MINUTE });
  if (reply.type === "reply") reply.choices[1].atMs = HALF_PAST_TWO;
  return { ...story, at: NOW };
})();
const [RINA, DIMAS] = FIRST.signals.map((s) => s.key);
const REMINDER: Story = {
  ...FIRST,
  at: HALF_PAST_TWO,
  reminder: true,
  needsYou: 1,
  lead: "Sudah 14:30. Kamu janji ke Rina mau cek login fix.",
  signals: [FIRST.signals[0]],
  parts: [
    {
      signal: RINA,
      text: "Sudah 14:30. Kamu janji ke Rina mau cek login fix.",
      blocks: [
        { type: "deadline", fromMs: NOW - 5 * MINUTE, dueMs: NOW + 55 * MINUTE },
        { type: "reply", ask: "Hasilnya bagaimana?", choices: [{ label: "Sudah, aman", casual: "Aman, Rin.", formal: "Aman, Rin.", mark: "", atMs: null, declines: false }] },
      ],
    },
  ],
};

const mount = async (story: Story) => {
  render(<StoryCard story={story} runId="run-1" />);
  await act(async () => {});
};
const part = (person: string) => within(screen.getByRole("button", { name: person }).closest("section")!);
const click = async (el: HTMLElement) => {
  fireEvent.click(el);
  await act(async () => {});
};
const last = () => rust.acts.at(-1);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  Object.assign(rust, { outcomes: {}, acts: [], fail: null, latest: null });
  rust.changed.clear();
  window.localStorage.clear();
  resetStoryStore();
  resetBriefStore();
});
afterEach(() => vi.useRealTimers());

describe("LotusBot reminds you (ADR-0072)", () => {
  it("sets the promised time by itself after sending, and lets the user cancel", async () => {
    await mount(FIRST);
    await click(screen.getByRole("button", { name: "Jam 14:30 ya" }));
    await click(screen.getByRole("button", { name: "Kirim ke Rina" }));
    expect(last()?.act).toMatchObject({ type: "reply", remindAt: HALF_PAST_TWO });
    expect(part("Rina").getByText("jam 14:30").closest("[role=status]")?.textContent).toContain("Oke, aku ingatkan jam 14:30.");
    await click(part("Rina").getByRole("button", { name: "Batalkan" }));
    expect(last()?.act).toEqual({ type: "forget" });
    expect(part("Rina").getByText("Oke, tidak jadi.")).toBeTruthy();
  });

  it("sets none for an answer that is for now", async () => {
    await mount(FIRST);
    await click(screen.getByRole("button", { name: "Kirim ke Rina" }));
    expect(last()?.act).not.toHaveProperty("remindAt");
    expect(screen.queryByText(/aku ingatkan/)).toBeNull();
  });

  it("offers good times on any message, and changes one that is set", async () => {
    await mount(FIRST);
    await click(part("Dimas").getByRole("button", { name: "Ingatkan aku nanti" }));
    await click(part("Dimas").getByRole("button", { name: /^16:30/ }));
    expect(last()).toEqual({ signal: DIMAS, act: { type: "remind", atMs: new Date(2026, 11, 23, 16, 30).getTime() } });
    await click(part("Dimas").getByRole("button", { name: "Ubah" }));
    const own = NOW + 3 * 60 * MINUTE;
    fireEvent.change(part("Dimas").getByLabelText("atau pilih sendiri"), { target: { value: fieldTime(own) } });
    await click(part("Dimas").getByRole("button", { name: "Pasang" }));
    expect(last()?.act).toEqual({ type: "remind", atMs: own });
    expect(part("Dimas").getByText("jam 17:05")).toBeTruthy();
  });

  it("refuses a time that is over, and shows why a time was not set", async () => {
    await mount(FIRST);
    await click(part("Dimas").getByRole("button", { name: "Ingatkan aku nanti" }));
    const set = () => part("Dimas").getByRole("button", { name: "Pasang" }) as HTMLButtonElement;
    for (const value of [fieldTime(NOW - MINUTE), ""]) {
      fireEvent.change(part("Dimas").getByLabelText("atau pilih sendiri"), { target: { value } });
      expect(set().disabled).toBe(true);
    }
    rust.fail = "database is locked";
    await click(part("Dimas").getByRole("button", { name: /^16:30/ }));
    expect(part("Dimas").getByRole("alert").textContent).toContain("database is locked");
  });

  it("says when it stayed quiet, as soon as that happens", async () => {
    rust.outcomes = { [RINA]: { reply: { text: "Jam 14:30 ya" }, remind: { atMs: HALF_PAST_TWO, state: "waiting", wroteMs: null } } };
    await mount(FIRST);
    rust.outcomes = { [RINA]: { reply: { text: "Jam 14:30 ya" }, remind: { atMs: HALF_PAST_TWO, state: "answered", wroteMs: NOW + 15 * MINUTE } } };
    await act(async () => rust.changed.forEach((load) => load()));
    expect(screen.getByText("Kamu sudah kabari Rina jam 14:20, jadi aku tidak ingatkan.")).toBeTruthy();
  });

  it("asks how it went, and writes nothing before the user says", async () => {
    vi.setSystemTime(HALF_PAST_TWO);
    await mount(REMINDER);
    expect(screen.getByText("Nara · pengingat, 14:30")).toBeTruthy();
    expect(screen.getByText("Hasilnya bagaimana?")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await click(screen.getByRole("button", { name: "Sudah, aman" }));
    expect((screen.getByRole("textbox", { name: "Balasan untuk Rina" }) as HTMLTextAreaElement).value).toBe("Aman, Rin.");
    expect(screen.queryByRole("button", { name: "Formal" })).toBeNull();
    await click(screen.getByRole("button", { name: "Kirim ke Rina" }));
    expect(last()?.act).toEqual({ type: "reply", text: "Aman, Rin." });
  });

  it("reminds again a little later, or never again", async () => {
    vi.setSystemTime(HALF_PAST_TWO);
    await mount(REMINDER);
    await click(screen.getByRole("button", { name: "Ingatkan aku lagi" }));
    expect(screen.getByRole("button", { name: /^14:50/ })).toBeTruthy();
    await click(screen.getByRole("button", { name: /^14:40/ }));
    expect(last()?.act).toEqual({ type: "remind", atMs: HALF_PAST_TWO + 10 * MINUTE });
    await click(screen.getByRole("button", { name: "Tidak perlu lagi" }));
    expect(screen.getByText("Oke, selesai. Aku tidak ingatkan lagi.")).toBeTruthy();
    expect(screen.queryByText("Hasilnya bagaimana?")).toBeNull();
  });

  it("puts it off from the corner, says so, and goes", async () => {
    vi.setSystemTime(HALF_PAST_TWO);
    rust.latest = { runId: "run-2", story: REMINDER };
    render(<StoryArrival />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Buka di Slack" })).toBeNull();
    rust.fail = "busy";
    await click(screen.getByRole("button", { name: "10 menit lagi" }));
    expect(screen.getByText(/busy/)).toBeTruthy();
    rust.fail = null;
    await click(screen.getByRole("button", { name: "10 menit lagi" }));
    expect(last()).toEqual({ signal: RINA, act: { type: "remind", atMs: HALF_PAST_TWO + 10 * MINUTE } });
    expect(screen.getByText("Oke, aku ingatkan lagi jam 14:40.")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(document.querySelector(".story-slip")).toBeNull();
  });
});
