import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rust = vi.hoisted(() => ({ outcomes: {} as Record<string, Record<string, unknown>>, acts: [] as unknown[], fail: null as string | null, latest: null as unknown, projects: [] as unknown[] }));
vi.mock("@/lib/tauri/runtime", () => ({
  isTauri: () => false,
  tauriInvoke: vi.fn(async (cmd: string, args?: { signal: string; act: { type: string } }) => {
    if (cmd === "lotusbot_story_outcomes") return rust.outcomes;
    if (cmd === "lotusbot_story_projects") return rust.projects;
    if (cmd === "lotusbot_latest_story") return rust.latest;
    if (cmd !== "lotusbot_story_act" || !args) return null;
    if (rust.fail) throw new Error(rust.fail);
    rust.acts.push(args);
    const { type, ...rest } = args.act;
    const left = type === "task" ? { taskId: "t1", number: 87, ...rest } : rest;
    rust.outcomes = { ...rust.outcomes, [args.signal]: { ...rust.outcomes[args.signal], [type]: left } };
    return rust.outcomes;
  }),
}));
vi.mock("../../../runtime/chat-runtime-client", async (original) => ({
  ...(await original<typeof import("../../../runtime/chat-runtime-client")>()),
  getLotusBotSoul: async () => ({ soul: { name: "Nara", avatar: null, body: "" } }),
}));
vi.mock("@/modules/automation/services/automation-api", () => ({ subscribeToAutomationChanges: () => () => {} }));
const openLink = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/link-router", () => ({ openLink }));

import { storySchema } from "../../../domain/story/story";
import { resetBriefStore } from "../../../runtime/brief-store";
import { resetStoryStore } from "../../../runtime/story-store";
import { OPEN_THREAD_EVENT } from "../../timeline/MorningBrief";
import { StoryArrival } from "../StoryArrival";
import { StoryCard } from "../StoryCard";
import { OVER_BROWSER_MS } from "@/modules/browser/native/use-beside-browser";

const RAW = JSON.parse(readFileSync(path.resolve(process.cwd(), "src-tauri/crates/lotus-automation/tests/fixtures/story.json"), "utf8"));
const STORY = storySchema.parse(RAW);
const [RINA, DIMAS, SARI, AYU] = STORY.signals.map((s) => s.key);

const mount = async () => {
  const view = render(<StoryCard story={STORY} runId="run-1" />);
  await act(async () => {});
  return view;
};
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
};

beforeEach(() => {
  Object.assign(rust, { outcomes: {}, acts: [], fail: null, latest: null, projects: [{ id: "w1", name: "Orbit" }, { id: "w2", name: "acme-web" }] });
  window.localStorage.clear();
  openLink.mockClear();
  resetStoryStore();
  resetBriefStore();
});

describe("LotusBot tells what needs you (ADR-0072)", () => {
  it("opens what the person wrote from their name", async () => {
    await mount();
    expect(screen.queryByText(/login fix on staging before 3 pm/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rina" }));
    expect(screen.getByText(/login fix on staging before 3 pm/)).toBeTruthy();
  });

  it("drafts the picked answer in the picked tone, sends the user's words, and folds", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Jam 14:30 ya" }));
    const box = () => screen.getByRole("textbox", { name: "Balasan untuk Rina" }) as HTMLTextAreaElement;
    expect(box().value).toBe("Jam 14:30 ya, Rin.");
    fireEvent.click(screen.getByRole("button", { name: "Formal" }));
    expect(box().value).toBe("Baik, Jam 14:30 ya.");
    fireEvent.change(box(), { target: { value: "Oke, 14:30." } });
    await click("Kirim ke Rina");
    expect(rust.acts).toEqual([{ runId: "run-1", signal: RINA, act: { type: "reply", text: "Oke, 14:30.", remindAt: 1798011000000 } }]);
    expect(screen.getByText("Terkirim ke Rina.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim ke Rina" })).toBeNull();
  });

  it("keeps the words when a send fails", async () => {
    await mount();
    rust.fail = "Slack is down";
    fireEvent.change(screen.getByRole("textbox", { name: "Balasan untuk Rina" }), { target: { value: "Oke." } });
    await click("Kirim ke Rina");
    expect(screen.getByRole("alert").textContent).toContain("Slack is down");
    expect((screen.getByRole("textbox", { name: "Balasan untuk Rina" }) as HTMLTextAreaElement).value).toBe("Oke.");
  });

  it("saves a task to the project picked, then offers to tell the person", async () => {
    await mount();
    fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "w2" } });
    await click("Simpan ke Tasks");
    expect(rust.acts).toEqual([{ runId: "run-1", signal: DIMAS, act: { type: "task", title: "Add the export button (TKT-123)", workspaceId: "w2" } }]);
    expect(screen.getByText("Tersimpan sebagai Task #87.")).toBeTruthy();
    await click("Kabari Dimas?");
    await click("Kirim ke Dimas");
    expect(rust.acts.at(-1)).toMatchObject({ signal: DIMAS, act: { type: "reply", text: "Noted, thanks!" } });
  });

  it("answers with an offered time, and sends one emoji", async () => {
    await mount();
    expect(screen.queryByRole("button", { name: "Kirim ke Sari" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^13:00/ }));
    await click("Kirim ke Sari");
    await click(/Kirim emoji ke Ayu/);
    expect(rust.acts).toMatchObject([
      { signal: SARI, act: { type: "reply", text: "13:00 works for me." } },
      { signal: AYU, act: { type: "react", emoji: "thanks" } },
    ]);
    expect(within(screen.getByRole("list")).getByText(/terkirim/)).toBeTruthy();
  });

  it("stays folded after a restart", async () => {
    rust.outcomes = { [RINA]: { reply: { text: "Oke." } }, [DIMAS]: { skip: {} } };
    await mount();
    expect(screen.queryByRole("button", { name: "Kirim ke Rina" })).toBeNull();
    expect(screen.getByText("Oke, aku lupakan yang ini.")).toBeTruthy();
  });
});

describe("the slip in the corner", () => {
  it("says the lead, opens LotusBot, and does not come back", async () => {
    rust.latest = { runId: "run-1", story: RAW };
    const opened: unknown[] = [];
    window.addEventListener(OPEN_THREAD_EVENT, (e) => opened.push((e as CustomEvent).detail));
    const view = render(<StoryArrival />);
    await act(async () => {});
    expect(screen.getByText(STORY.lead)).toBeTruthy();
    await click("Lihat");
    expect(opened).toEqual([{}]);
    expect(screen.queryByText(STORY.lead)).toBeNull();
    view.unmount();
    render(<StoryArrival />);
    await act(async () => {});
    expect(screen.queryByText(STORY.lead)).toBeNull();
  });

  it("carries LotusBot's own name", async () => {
    rust.latest = { runId: "run-1", story: RAW };
    render(<StoryArrival />);
    await act(async () => {});
    expect(screen.getByText("Nara")).toBeTruthy();
  });

  it("makes a browser give way, steps aside after a while, and comes back when the browser is gone", async () => {
    vi.useFakeTimers();
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    const page = document.body.appendChild(document.createElement("div"));
    page.className = "chat-stage-page";
    try {
      rust.latest = { runId: "run-1", story: RAW };
      render(<StoryArrival />);
      await act(async () => {});
      const slip = () => document.querySelector(".story-slip");
      expect(slip()?.hasAttribute("data-covers-browser")).toBe(true);
      act(() => void vi.advanceTimersByTime(OVER_BROWSER_MS - 1000));
      expect(slip()).not.toBeNull();
      act(() => void vi.advanceTimersByTime(1000));
      expect(slip()).toBeNull();
      page.remove();
      act(() => void vi.advanceTimersByTime(500));
      expect(slip()).not.toBeNull();
    } finally {
      page.remove();
      box.mockRestore();
      vi.useRealTimers();
    }
  });

  it("opens the message in Slack", async () => {
    rust.latest = { runId: "run-1", story: RAW };
    render(<StoryArrival />);
    await act(async () => {});
    await click("Buka di Slack");
    expect(openLink).toHaveBeenCalledWith(STORY.signals[0].link, expect.anything());
  });
});
