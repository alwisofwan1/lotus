import "@/lib/zod-jitless";
import { z } from "zod";
import { idsIn, type ToolCall } from "../tool-ids";

/**
 * A way of working the user taught once (ADR-0074). Rust owns the rules (crate lotus-automation › recipe);
 * the chat draws it and sends clicks. Both sides test against `tests/fixtures/recipe.json` in that crate.
 */
const lang = z.enum(["en", "id"]).catch("en");
const stepSchema = z.object({ text: z.string(), ask: z.boolean() });
export type RecipeStep = z.infer<typeof stepSchema>;

export const recipeSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** What the user says to start it. */
  when: z.string(),
  steps: z.array(stepSchema),
  lang,
  state: z.enum(["draft", "saved", "declined", "forgotten"]),
  /** Whose steps these are; empty: the user's own. */
  from: z.string(),
  /** Written after the agent read text from outside Lotus. */
  outside: z.boolean(),
  offer: z.boolean(),
  /** The saved one this draft changes. */
  base: z.string().nullable(),
  /** The steps such a change adds, by index. */
  fresh: z.array(z.number()),
  uses: z.number(),
  usedMs: z.number().nullable(),
});
export type Recipe = z.infer<typeof recipeSchema>;
export type RecipeWords = Pick<Recipe, "title" | "when" | "steps">;
export type RecipeAct = { type: "save"; words: RecipeWords } | { type: "decline" | "forget" | "restore" };

export const runSchema = z.object({
  id: z.string(),
  title: z.string(),
  lang,
  steps: z.array(
    z.object({
      text: z.string(),
      ask: z.boolean(),
      state: z.enum(["todo", "doing", "ask", "done", "failed", "skipped"]),
      note: z.string(),
      /** The words on the button of a step that waits; empty: the chat's own. */
      go: z.string(),
    }),
  ),
  stopped: z.boolean(),
});
export type RecipeRun = z.infer<typeof runSchema>;
export type RunStep = RecipeRun["steps"][number];
export type RunAct = { type: "go" | "stop" };

export const waitingStep = (run: RecipeRun): RunStep | null => (run.stopped ? null : (run.steps.find((s) => s.state === "ask") ?? null));
/** Every step came to an end, and none went wrong. */
export const finished = (run: RecipeRun): boolean => run.steps.every((s) => s.state === "done" || s.state === "skipped");

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The way of working for `task`: all words of its name are in it. The most precise name wins. */
export function recipeFor(task: string, recipes: readonly Recipe[]): Recipe | null {
  const said = new Set(wordsOf(task));
  const fits = recipes.filter((r) => {
    const name = wordsOf(r.title);
    return name.length > 0 && name.every((w) => said.has(w));
  });
  return fits.sort((a, b) => wordsOf(b.title).length - wordsOf(a.title).length)[0] ?? null;
}

/** The recipes and runs a turn's tool calls touched. Only ids: the cards show what each one is now. */
export interface TouchedRecipes {
  drafts: string[];
  /** The list it read, when the turn did nothing else with them. */
  list: string[];
  runs: string[];
}

function touched(calls: readonly ToolCall[]): TouchedRecipes | null {
  const drafts = idsIn(calls, /lotus_recipe_propose$/);
  const runs = idsIn(calls, /lotus_recipe_(start|step)$/, "run");
  const list = drafts.length || runs.length ? [] : idsIn(calls, /lotus_recipe_list$/);
  return drafts.length || runs.length || list.length ? { drafts, list, runs } : null;
}

/** Per turn. A run that goes on over several turns is drawn once, where it is now. */
export function recipesByTurn(turns: readonly { id: string; calls: readonly ToolCall[] }[]): Map<string, TouchedRecipes> {
  const found = new Map<string, TouchedRecipes>();
  const seen = new Set<string>();
  for (const { id, calls } of [...turns].reverse()) {
    const all = touched(calls);
    if (!all) continue;
    const runs = all.runs.filter((run) => !seen.has(run));
    runs.forEach((run) => seen.add(run));
    if (runs.length || all.drafts.length || all.list.length) found.set(id, { ...all, runs });
  }
  return found;
}
