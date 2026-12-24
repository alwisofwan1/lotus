import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Recipe, RecipeRun, RecipeWords } from "../../../domain/recipe/recipe";

type Call = { id: string; ids?: string[] | null; act: { type: string; words?: RecipeWords } };
const rust = vi.hoisted(() => ({ recipes: [] as unknown[], run: null as unknown, acts: [] as unknown[], fail: null as string | null }));
vi.mock("@/lib/tauri/runtime", () => ({
  isTauri: () => false,
  tauriInvoke: vi.fn(async (cmd: string, args?: Call) => {
    const all = rust.recipes as Recipe[];
    if (cmd === "lotusbot_recipes") return all.filter((r) => (args?.ids ? args.ids.includes(r.id) : r.state === "saved"));
    if (cmd === "lotusbot_recipe_run") return rust.run;
    if (rust.fail) throw new Error(rust.fail);
    const what = args!.act;
    rust.acts.push(what);
    if (cmd === "lotusbot_recipe_run_act") {
      const run = rust.run as RecipeRun;
      return (rust.run = what.type === "stop" ? { ...run, stopped: true } : { ...run, steps: run.steps.map((s) => (s.state === "ask" ? { ...s, state: "doing" } : s)) });
    }
    const state = { save: "saved", decline: "declined", forget: "forgotten", restore: "saved" }[what.type] as Recipe["state"];
    rust.recipes = all.map((r) => (r.id === args!.id ? { ...r, ...what.words, state } : r));
    return (rust.recipes as Recipe[]).find((r) => r.id === args!.id);
  }),
}));
vi.mock("@/modules/automation/services/automation-api", () => ({ subscribeToAutomationChanges: () => () => {} }));

import { LotusBotRecipesSection } from "@/modules/lotus-settings/sections/LotusBotRecipesSection";
import { TurnActionsContext, type TurnActions } from "../../ChatTurnActions";
import { RecipeCards } from "../RecipeCards";
import { StartRecipe } from "../StartRecipe";

const deploy = (more: Partial<Recipe> = {}): Recipe => ({
  id: "r1", title: "Deploy Orbit", when: "siapkan deploy", lang: "id", state: "draft", from: "", outside: false, offer: false, base: null, fresh: [], uses: 0, usedMs: null,
  steps: [{ text: "CI hijau", ask: false }, { text: "Deploy", ask: true }],
  ...more,
});
const running = (states: RecipeRun["steps"][number]["state"][], more: Partial<RecipeRun> = {}): RecipeRun => ({
  id: "u1", title: "Deploy Orbit", lang: "id", stopped: false,
  steps: states.map((state, i) => ({ text: ["CI hijau", "Deploy"][i], ask: i === 1, state, note: state === "done" ? "212 tes lulus." : "", go: state === "ask" ? "Deploy sekarang" : "" })),
  ...more,
});
const say = vi.fn(async (_text: string) => {});
const show = async (ui: React.ReactNode, actions: Partial<TurnActions> | null = { say }) => {
  render(<TurnActionsContext.Provider value={actions as TurnActions | null}>{ui}</TurnActionsContext.Provider>);
  await act(async () => {});
};
const card = (part: Partial<Parameters<typeof RecipeCards>[0]["touched"]>, live = false) => <RecipeCards touched={{ drafts: [], list: [], runs: [], ...part }} live={live} />;
const click = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  Object.assign(rust, { recipes: [], run: null, acts: [], fail: null });
  say.mockReset().mockResolvedValue(undefined);
});

describe("a way the user teaches", () => {
  it("saves exactly what is on the card, corrections included", async () => {
    rust.recipes = [deploy()];
    await show(card({ drafts: ["r1"] }));
    expect(screen.getByText("Kupakai saat kamu bilang “siapkan deploy” atau yang mirip.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Langkah 1"), { target: { value: "CI hijau\ndi main" } });
    fireEvent.keyDown(screen.getByLabelText("Langkah 1"), { key: "Enter" });
    expect(screen.getByLabelText("Langkah 2")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Langkah 2"), { target: { value: "Backup" } });
    await click("Tambah langkah");
    await click("Simpan");
    expect(rust.acts).toEqual([
      { type: "save", words: { title: "Deploy Orbit", when: "siapkan deploy", steps: [{ text: "CI hijau di main", ask: false }, { text: "Backup", ask: false }, { text: "Deploy", ask: true }] } },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Tersimpan. Lain kali cukup bilang “siapkan deploy”.");
    await click("Lihat semua cara");
    expect(await screen.findByText("3 langkah · belum pernah dipakai")).toBeInTheDocument();
  });

  it("cannot be saved without steps, and says why a save failed", async () => {
    rust.recipes = [deploy()];
    await show(card({ drafts: ["r1"] }));
    rust.fail = "disk full";
    await click("Simpan");
    expect(screen.getByRole("alert")).toHaveTextContent("disk full");
    await click("Buang langkah 2");
    await click("Buang langkah 1");
    expect(screen.getByRole("button", { name: "Simpan" })).toBeDisabled();
  });

  it("asks before it shows an offer, and takes no for an answer", async () => {
    rust.recipes = [deploy({ offer: true })];
    await show(card({ drafts: ["r1"] }));
    expect(screen.queryByLabelText("Nama")).toBeNull();
    await click("Tidak usah");
    expect(screen.getByRole("status")).toHaveTextContent("Aku tidak tawarkan ini lagi");
  });

  it("warns when the steps are not the user's own", async () => {
    rust.recipes = [deploy({ from: "pesan Rina di Slack" }), deploy({ id: "r2", outside: true })];
    await show(card({ drafts: ["r1", "r2"] }));
    expect(screen.getByText(/ambil dari pesan Rina di Slack, bukan darimu/)).toBeInTheDocument();
    expect(screen.getByText(/membaca teks dari luar Lotus/)).toBeInTheDocument();
  });

  it("marks the step a change adds", async () => {
    rust.recipes = [deploy({ base: "r0", fresh: [1] })];
    await show(card({ drafts: ["r1"] }));
    expect(screen.getByLabelText("Langkah 2").closest("li")).toHaveAttribute("data-fresh");
    expect(screen.getByRole("button", { name: "Simpan perubahan" })).toBeEnabled();
  });
});

describe("a way in use", () => {
  it("shows what is done and waits for the user's click", async () => {
    rust.run = running(["done", "ask"]);
    await show(card({ runs: ["u1"] }));
    expect(screen.getByText("212 tes lulus.")).toBeInTheDocument();
    await click("Deploy sekarang");
    expect(say).toHaveBeenCalledWith("Lanjut: Deploy");
    expect(rust.acts).toEqual([{ type: "go" }]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the button when the message did not go", async () => {
    rust.run = running(["done", "ask"]);
    say.mockRejectedValue(new Error("offline"));
    await show(card({ runs: ["u1"] }));
    await click("Deploy sekarang");
    expect(rust.acts).toEqual([]);
    expect(screen.getByRole("button", { name: "Deploy sekarang" })).toBeEnabled();
  });

  it("stops where the user says", async () => {
    rust.run = running(["done", "ask"]);
    await show(card({ runs: ["u1"] }));
    await click("Berhenti di sini");
    expect(say).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Berhenti di sini.");
  });

  it("says a step is under way only while the agent works", async () => {
    rust.run = running(["doing", "todo"]);
    await show(card({ runs: ["u1"] }, true));
    expect(screen.getByText("sedang jalan…")).toBeInTheDocument();
    expect(screen.getByText("tunggu klikmu")).toBeInTheDocument();
  });

  it("starts from a reminder of the same thing", async () => {
    rust.recipes = [deploy({ state: "saved" })];
    await show(<><StartRecipe task="Deploy Orbit jam 14" lang="id" /><StartRecipe task="Call Rina" lang="id" /></>);
    await click("Mulai dengan caraku");
    expect(say).toHaveBeenCalledWith("Mulai “Deploy Orbit” dengan caraku.");
    expect(screen.getByRole("button", { name: "Mulai dengan caraku" })).toBeDisabled();
  });
});

describe("Settings › LotusBot › Your ways", () => {
  it("changes one, forgets it and brings it back", async () => {
    rust.recipes = [deploy({ state: "saved" })];
    await show(<LotusBotRecipesSection />, null);
    await click("Change");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Deploy" } });
    await click("Save changes");
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
    expect(screen.getByText("Deploy")).toBeInTheDocument();
    await click("Forget");
    expect(screen.getByText("I forgot it.")).toBeInTheDocument();
    await click("Bring it back");
    expect(screen.getByRole("button", { name: "Forget" })).toBeInTheDocument();
  });
});
