import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { finished, recipeFor, recipesByTurn, recipeSchema, runSchema, waitingStep, type Recipe } from "../recipe";
import { recipeNote, recipeText } from "../words";

const fixture = JSON.parse(readFileSync("src-tauri/crates/lotus-automation/tests/fixtures/recipe.json", "utf8")) as { recipe: unknown; run: unknown };
const recipe = recipeSchema.parse(fixture.recipe);
const named = (title: string, more: Partial<Recipe> = {}): Recipe => ({ ...recipe, id: title, title, ...more });
const call = (tool: string, answer: unknown) => ({ name: `mcp__lotus__${tool}`, output: JSON.stringify(answer) });

describe("a way of working", () => {
  it("reads what Rust writes", () => {
    const run = runSchema.parse(fixture.run);
    expect(run.steps.map((s) => s.state)).toEqual(["doing", "todo", "todo"]);
    expect([waitingStep(run), finished(run)]).toEqual([null, false]);
  });

  it("fits a task that holds its whole name, and the most precise one wins", () => {
    const all = [named("Deploy"), named("Deploy Orbit"), named("Release notes")];
    expect(recipeFor("deploy orbit, jam 14", all)?.title).toBe("Deploy Orbit");
    expect(recipeFor("Deploy the site", all)?.title).toBe("Deploy");
    expect(recipeFor("Redeploy Orbit", all)).toBeNull();
  });

  it("says when it was last used", () => {
    const now = new Date(2026, 11, 24, 10).getTime();
    const note = (days: number, uses = 3) => recipeNote(named("x", { uses, usedMs: now - days * 86_400_000 }), recipeText("id"), now);
    expect(recipeNote(recipe, recipeText("id"), now)).toBe("3 langkah · belum pernah dipakai");
    expect(note(0)).toBe("3 langkah · terakhir dipakai hari ini, sudah 3 kali");
    expect(note(2)).toBe("3 langkah · terakhir dipakai Selasa, sudah 3 kali");
    expect(note(20)).toContain("4 Desember");
  });
});

describe("what a turn touched", () => {
  it("draws a run once, in the last turn that went on with it", () => {
    const turns = [
      { id: "t1", calls: [call("lotus_recipe_list", { recipes: [{ id: "r1" }] }), call("lotus_recipe_start", { run: "u1", steps: [] })] },
      { id: "t2", calls: [call("lotus_remind_list", { errands: [{ id: "e1" }] })] },
      { id: "t3", calls: [call("lotus_recipe_step", { run: "u1", steps: [] })] },
    ];
    expect([...recipesByTurn(turns)]).toEqual([["t3", { drafts: [], list: [], runs: ["u1"] }]]);
  });

  it("draws a draft where it was made, and a list only when nothing else was done", () => {
    const turns = [
      { id: "t1", calls: [call("lotus_recipe_list", { recipes: [{ id: "r1" }] }), call("lotus_recipe_propose", { draft: { id: "d1", title: 'say "id":"x"' } })] },
      { id: "t2", calls: [call("lotus_recipe_list", { recipes: [{ id: "r1" }, { id: "r2" }] })] },
    ];
    expect([...recipesByTurn(turns)]).toEqual([
      ["t2", { drafts: [], list: ["r1", "r2"], runs: [] }],
      ["t1", { drafts: ["d1"], list: [], runs: [] }],
    ]);
  });
});
