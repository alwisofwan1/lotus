import { describe, expect, it, vi } from "vitest";
import { RECIPE_TOOLS, recipeHandlers } from "../lotus-mcp-recipe-tools.mjs";
import { __testables } from "../lotus-mcp-server.mjs";

describe("lotus_recipe_*", () => {
  it("sends each call to one route with its name and the chat it came from", async () => {
    const callLotus = vi.fn(async () => ({ ok: true, body: '{"recipes":[]}' }));
    const handlers = recipeHandlers({ callLotus, textResult: (text) => text, env: { LOTUS_CHAT_THREAD_ID: "c1" } });
    expect(await handlers.lotus_recipe_list()).toBe('{"recipes":[]}');
    await handlers.lotus_recipe_start({ id: "r1" });
    expect(callLotus.mock.calls).toEqual([
      ["/v1/recipes", { tool: "lotus_recipe_list", args: {}, caller: "c1" }],
      ["/v1/recipes", { tool: "lotus_recipe_start", args: { id: "r1" }, caller: "c1" }],
    ]);
  });

  it("is offered in a chat only, where the card with the Save button is drawn", () => {
    const names = (env) => __testables.toolsForEnv(env, null).map((tool) => tool.name);
    for (const { name } of RECIPE_TOOLS) {
      expect(names({ LOTUS_CHAT_THREAD_ID: "c1" })).toContain(name);
      expect(names({ LOTUS_PANE_ID: "p1" })).not.toContain(name);
    }
  });

  it("gives an agent no way to save, which is the user's click", () => {
    expect(RECIPE_TOOLS.map((t) => t.name)).toEqual(["lotus_recipe_propose", "lotus_recipe_list", "lotus_recipe_start", "lotus_recipe_step"]);
  });
});
