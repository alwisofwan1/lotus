import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Errand } from "../../../domain/errand/errand";

type Act = { type: string; atMs?: number; kind?: string; on?: boolean };
const rust = vi.hoisted(() => ({ errands: [] as unknown[], acts: [] as unknown[], sent: [] as unknown[], outcomes: {} as Record<string, unknown>, latest: null as unknown, fail: null as string | null }));
vi.mock("@/lib/tauri/runtime", () => ({
  isTauri: () => false,
  tauriInvoke: vi.fn(async (cmd: string, args?: { id: string; ids?: string[] | null; signal: string; act: Act }) => {
    const all = rust.errands as Errand[];
    if (cmd === "lotusbot_errands") return all.filter((e) => (args?.ids ? args.ids.includes(e.id) : e.state === "open"));
    if (cmd === "lotusbot_story_outcomes") return rust.outcomes;
    if (cmd === "lotusbot_latest_story") return rust.latest;
    if (cmd === "lotusbot_story_act") {
      rust.sent.push(args!.act);
      return (rust.outcomes = { [args!.signal]: { reply: args!.act } });
    }
    if (cmd !== "lotusbot_errand_act") return null;
    if (rust.fail) throw new Error(rust.fail);
    const what = args!.act;
    rust.acts.push(what);
    // As watch/errand.rs does it.
    const change = (e: Errand): Errand => {
      switch (what.type) {
        case "nudge":
          return { ...e, nudges: e.nudges.map((n) => (n.kind === what.kind ? { ...n, state: what.on ? "waiting" : "off" } : n)) };
        case "move":
          return { ...e, movedMs: Date.now(), occasion: { type: "day", atMs: what.atMs!, allDay: false }, nudges: [{ kind: "morning", atMs: new Date(what.atMs!).setHours(9, 0), state: "waiting" }] };
        case "keep":
          return { ...e, keptFrom: [...e.keptFrom, what.atMs!] };
        case "ready":
          return { ...e, ready: true };
        case "done":
          return { ...e, state: "done" };
        case "cancel":
          return { ...e, state: "cancelled" };
        case "restore":
          return { ...e, state: "open" };
        default:
          return e;
      }
    };
    rust.errands = all.map((e) => (e.id === args!.id ? change(e) : e));
    return (rust.errands as Errand[]).find((e) => e.id === args!.id);
  }),
}));
vi.mock("../../../runtime/chat-runtime-client", async (original) => ({
  ...(await original<typeof import("../../../runtime/chat-runtime-client")>()),
  getLotusBotSoul: async () => ({ soul: { name: "Nara", avatar: null, body: "" } }),
}));
vi.mock("@/modules/automation/services/automation-api", () => ({ subscribeToAutomationChanges: () => () => {} }));
vi.mock("@/lib/link-router", () => ({ openLink: vi.fn(async () => {}) }));

import { openLink } from "@/lib/link-router";
import { LotusBotErrandsSection } from "@/modules/lotus-settings/sections/LotusBotErrandsSection";
import { storySchema, type Story, type StoryBlock } from "../../../domain/story/story";
import { resetStoryStore } from "../../../runtime/story-store";
import { StoryArrival } from "../../story/StoryArrival";
import { StoryCard } from "../../story/StoryCard";
import { ErrandCards } from "../ErrandCards";

const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const THURSDAY = at(24, 10, 12);
const TUESDAY = at(29, 14);
const deploy = (more: Partial<Errand> = {}): Errand => ({
  id: "run/a", title: "Deploy Orbit", person: "Andi", lang: "id", personLang: "id", state: "open", ready: false, movedMs: null, keptFrom: [], news: null, link: null,
  occasion: { type: "day", atMs: TUESDAY, allDay: false },
  nudges: [
    { kind: "day_before", atMs: at(28, 16, 30), state: "waiting" },
    { kind: "morning", atMs: at(29, 9), state: "waiting" },
    { kind: "half_hour", atMs: at(29, 13, 30), state: "off" },
  ],
  ...more,
});
const pull = (more: Partial<Errand> = {}): Errand => ({
  ...deploy(), id: "pr", title: "PR login", person: "", nudges: [],
  occasion: { type: "event", source: "github", happening: "merged", target: "acme/acme-web#412", name: "Fix login redirect", link: "https://github.com/acme/acme-web/pull/412", untilMs: at(31) },
  ...more,
});
const story = (block: StoryBlock, toldAt: number, reminder = false): Story =>
  storySchema.parse({
    version: 1, at: toldAt, lang: "id", lead: "Hari ini deploy Orbit, jam 14:00.", needsYou: 1, reminder,
    signals: [{ key: "s1", source: "slack", person: "Andi", place: "DM", quote: "Deploy on Tuesday?", link: "https://acme.example/1", atMs: THURSDAY }],
    parts: [{ signal: "s1", text: "Andi minta deploy Orbit.", blocks: [block] }],
  });

const settle = () => act(async () => {});
const mount = async (ui: React.ReactElement) => {
  const view = render(ui);
  await settle();
  return view;
};
const tell = (block: StoryBlock, toldAt: number, reminder = true) => mount(<StoryCard story={story(block, toldAt, reminder)} runId="run" />);
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const text = () => document.body.textContent;

beforeEach(() => {
  vi.useFakeTimers({ now: THURSDAY, toFake: ["Date"] });
  Object.assign(rust, { errands: [deploy()], acts: [], sent: [], outcomes: {}, latest: null, fail: null });
  resetStoryStore();
  window.localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("a date LotusBot keeps", () => {
  const fresh: StoryBlock = { type: "errand", errand: "run/a" };

  it("is there without a click: the week, the two times, and no second reminder link", async () => {
    await tell(fresh, THURSDAY, false);
    expect(text()).toContain("Aku ingatkan Senin 16:30 dan Selasa 09:00.");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Hari ini24", "Jum25", "Sab26", "Min27", "Sen28⏰ 16:30", "Sel29⏰ 09:00", "Rab30"]);
    expect(screen.queryByRole("button", { name: "Ingatkan aku nanti" })).toBeNull();
    expect(screen.getByRole("button", { name: "Buka di Slack" })).toBeTruthy();
  });

  it("changes one time, and can be cancelled and set again", async () => {
    await tell(fresh, THURSDAY, false);
    await press("Ubah");
    await press("30 menit sebelumnya, 13:30");
    await press("Sehari sebelumnya, 16:30");
    await press("Selesai");
    expect(text()).toContain("Aku ingatkan Selasa 09:00 dan Selasa 13:30.");
    await press("Batalkan");
    expect(text()).toContain("Oke, aku tidak ingatkan.");
    await press("Pasang lagi");
    expect(rust.acts.at(-1)).toEqual({ type: "restore" });
    expect(text()).toContain("Aku ingatkan");
  });

  it("says why a click did not work and stays as it was", async () => {
    await tell(fresh, THURSDAY, false);
    rust.fail = "this one is finished";
    await press("Batalkan");
    expect(screen.getByRole("alert").textContent).toContain("this one is finished");
    expect(text()).toContain("Senin 16:30");
  });
});

describe("a reminder that came", () => {
  it("the day before: ready keeps the last one", async () => {
    vi.setSystemTime(at(28, 16, 30));
    rust.errands = [deploy({ nudges: deploy().nudges.map((n, i) => (i === 0 ? { ...n, state: "told" } : n)) })];
    await tell({ type: "errand", errand: "run/a", told: "day_before" }, at(28, 16, 30));
    expect(screen.queryByText("sekarang")).toBeNull();
    await press("Sudah siap");
    expect(text()).toContain("Mantap. Besok jam 09:00 aku ingatkan sekali lagi.");
  });

  it("on the day: the time left, then done", async () => {
    vi.setSystemTime(at(29, 9));
    await tell({ type: "errand", errand: "run/a", told: "morning" }, at(29, 9));
    expect(screen.getByText("sekarang")).toBeTruthy();
    expect(text()).toContain("14:00, deploy");
    await press("Sudah selesai");
    expect(rust.acts).toEqual([{ type: "done" }]);
    expect(text()).toContain("Beres. Aku tidak ingatkan lagi.");
  });

  it("tells the person only what the user sends", async () => {
    vi.setSystemTime(at(29, 9));
    await tell({ type: "errand", errand: "run/a", told: "morning" }, at(29, 9));
    await press("Kabari Andi");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Halo Andi, deploy Orbit tetap jam 14:00 hari ini ya.");
    expect(rust.sent).toEqual([]);
    await press("Kirim ke Andi");
    expect(rust.sent).toEqual([{ type: "reply", text: "Halo Andi, deploy Orbit tetap jam 14:00 hari ini ya." }]);
    expect(text()).toContain("Terkirim ke Andi.");
    // The day itself is still to be done.
    expect(screen.getByRole("button", { name: "Sudah selesai" })).toBeTruthy();
  });

  it("moves the day, then offers to ask the person", async () => {
    vi.setSystemTime(at(29, 9));
    await tell({ type: "errand", errand: "run/a", told: "morning" }, at(29, 9));
    await press("Geser hari");
    await press(/Rabu 30.*jam 14:00/);
    expect(rust.acts).toEqual([{ type: "move", atMs: at(30, 14), allDay: false }]);
    expect(text()).toContain("Oke, pengingatku pindah ke Rabu. Andi belum tahu. Mau kabari?");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Halo Andi, deploy Orbit bisa kita geser ke Rabu jam 14:00?");
  });

  it("something that happened only opens", async () => {
    rust.errands = [pull({ news: { type: "merged" } })];
    await tell({ type: "errand", errand: "pr", told: "happened" }, THURSDAY);
    await press("Buka di GitHub");
    expect(vi.mocked(openLink).mock.calls.at(-1)?.[0]).toBe("https://github.com/acme/acme-web/pull/412");
  });

  it("can come back in an hour from the corner", async () => {
    rust.latest = { runId: "run", story: story({ type: "errand", errand: "run/a", told: "morning" }, THURSDAY, true) };
    await mount(<StoryArrival />);
    await press("1 jam lagi");
    expect(rust.acts).toEqual([{ type: "snooze", atMs: THURSDAY + 3_600_000 }]);
    expect(text()).toContain("Oke, aku ingatkan lagi jam 11:12.");
  });
});

describe("somebody asks for another day", () => {
  const move: StoryBlock = { type: "move", errand: "run/a", fromMs: TUESDAY, atMs: at(30, 14), allDay: false };
  it("moves only when the user says so", async () => {
    await tell(move, THURSDAY, false);
    await press("Pindahkan ke Rabu");
    expect(rust.acts).toEqual([{ type: "move", atMs: at(30, 14), allDay: false }]);
    expect(text()).toContain("Oke. Sekarang aku ingatkan Rabu 09:00.");
  });
  it("or stays", async () => {
    await tell(move, THURSDAY, false);
    await press("Tetap Selasa");
    expect(text()).toContain("Oke, tetap Selasa.");
  });
});

describe("under LotusBot's own reply", () => {
  it("draws what was set, or what it waits for", async () => {
    rust.errands = [deploy(), pull()];
    await mount(<ErrandCards touched={{ ids: ["run/a", "pr"], list: false }} />);
    expect(text()).toContain("Aku ingatkan Senin 16:30 dan Selasa 09:00.");
    expect(text()).toContain("Aku jaga acme/acme-web#412, “Fix login redirect”. Begitu di-merge, aku kabari kamu sekali. Lalu aku berhenti.");
    expect(text()).toContain("Kalau sampai 31 Desember belum terjadi, aku bilang juga.");
  });

  it("lists all by day, what waits for an event last", async () => {
    rust.errands = [deploy(), pull()];
    await mount(<ErrandCards touched={{ ids: ["run/a", "pr"], list: true }} />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Selasa, 29 Desember", "Menunggu kejadian"]);
    expect(text()).toContain("Diminta Andi · ingatkan Senin 16:30 dan Selasa 09:00");
    expect(text()).toContain("PR login di-merge");
    await press("Berhenti");
    await press("Selesai");
    expect(rust.acts).toEqual([{ type: "cancel" }, { type: "done" }]);
    expect(text()).toContain("Oke, selesai");
    expect(text()).toContain("Oke, berhenti");
  });
});

describe("Settings › LotusBot › Reminders", () => {
  it("shows the same list in English, or how to start", async () => {
    const view = await mount(<LotusBotErrandsSection />);
    expect(text()).toContain("Tuesday 29 December");
    expect(text()).toContain("Asked by Andi · reminds you Monday 16:30 and Tuesday 09:00");
    view.unmount();
    rust.errands = [];
    await mount(<LotusBotErrandsSection />);
    expect(text()).toContain("Nothing yet.");
  });
});
