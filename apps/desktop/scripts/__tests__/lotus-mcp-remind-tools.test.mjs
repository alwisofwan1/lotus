import { describe, expect, it, vi } from "vitest";
import { REMIND_TOOLS, remindHandlers } from "../lotus-mcp-remind-tools.mjs";
import { __testables } from "../lotus-mcp-server.mjs";

describe("lotus_remind_*", () => {
  it("sends each call to one route with its name, and answers with the body", async () => {
    const callLotus = vi.fn(async () => ({ ok: true, body: '{"errands":[]}' }));
    const handlers = remindHandlers({ callLotus, textResult: (text) => text });
    const args = { title: "Deploy Orbit", at: "2026-12-29T14:00", person: "Andi" };
    expect(await handlers.lotus_remind_set(args)).toBe('{"errands":[]}');
    await handlers.lotus_remind_list();
    expect(callLotus.mock.calls).toEqual([
      ["/v1/errands", { tool: "lotus_remind_set", args }],
      ["/v1/errands", { tool: "lotus_remind_list", args: {} }],
    ]);
  });

  it("is offered to every agent: the skill lotus-remind is, too", () => {
    const names = (env) => __testables.toolsForEnv(env, null).map((tool) => tool.name);
    for (const { name } of REMIND_TOOLS) {
      expect(names({ LOTUS_CHAT_THREAD_ID: "c1" })).toContain(name);
      expect(names({ LOTUS_PANE_ID: "p1" })).toContain(name);
    }
  });
});
