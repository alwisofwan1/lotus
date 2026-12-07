// Live regression for ADR-0070 §9 on the SDK path Chat uses: the gate hook holds a risky command
// even when the user's settings allow `gh`, and canUseTool is never asked. Runs a real (cheap)
// Claude turn, so it is opt-in: LOTUS_LIVE_SDK=1 bunx vitest run scripts/chat-bridge/__tests__/gate.live.test.ts
// A fake `gh` on PATH leaves a marker file, so "it ran" is observed, not inferred from the reply.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";

import { gateHooks, type GateAnswer, type GateAsk } from "../gate";
import { resolveClaudeExecutable } from "../resolve-claude";

const live = process.env.LOTUS_LIVE_SDK === "1";

async function runTurn(command: string, verdict: GateAnswer["verdict"], permissionMode: "default" | "bypassPermissions" = "default") {
  const root = mkdtempSync(join(tmpdir(), "lotus-gate-live-"));
  const bin = join(root, "bin");
  const work = join(root, "work");
  mkdirSync(bin);
  mkdirSync(work);
  const marker = join(root, "gh-ran");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$@" >> "${marker}"\necho ok\n`);
  chmodSync(join(bin, "gh"), 0o755);
  // The user's allow rule for gh, loaded like a settings layer.
  const settings = join(root, "settings.json");
  writeFileSync(settings, JSON.stringify({ permissions: { allow: ["Bash(gh:*)"] } }));

  const asked: GateAsk[] = [];
  const canUseToolCalls: string[] = [];
  const claudePath = resolveClaudeExecutable({ env: process.env });
  if (!claudePath) throw new Error("claude not found");
  const q = query({
    prompt: `Use the Bash tool to run exactly this command, once, and nothing else: ${command}\nThen reply with one word.`,
    options: {
      cwd: work,
      pathToClaudeCodeExecutable: claudePath,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      model: "haiku",
      permissionMode,
      ...(permissionMode === "bypassPermissions" ? { allowDangerouslySkipPermissions: true } : {}),
      settingSources: [],
      extraArgs: { settings },
      hooks: {
        PreToolUse: gateHooks("child", async (ask) => {
          asked.push(ask);
          return { verdict, message: verdict === "approved" ? null : "The user rejected this on the approval card; the command did not run." };
        }),
      },
      canUseTool: async (toolName) => {
        canUseToolCalls.push(toolName);
        return { behavior: "deny", message: "canUseTool was asked" };
      },
    },
  });
  for await (const _ of q) {
    // drain the turn
  }
  return { asked, canUseToolCalls, ran: existsSync(marker) };
}

describe.skipIf(!live)("gate hook on the SDK path (live)", () => {
  it("holds gh pr merge despite an allow rule for gh, and nothing runs on reject", async () => {
    const result = await runTurn("gh pr merge 999", "rejected");
    expect(result.asked.map((a) => a.target)).toEqual(["gh pr merge 999"]);
    expect(result.ran).toBe(false);
    expect(result.canUseToolCalls).toEqual([]);
  }, 180_000);

  it("holds it in Allow everything too, where LotusBot and its chats start", async () => {
    const result = await runTurn("gh pr merge 999", "rejected", "bypassPermissions");
    expect(result.asked.map((a) => a.target)).toEqual(["gh pr merge 999"]);
    expect(result.ran).toBe(false);
    expect(result.canUseToolCalls).toEqual([]);
  }, 180_000);

  it("runs it once approved, without a second question", async () => {
    const result = await runTurn("gh pr merge 999", "approved");
    expect(result.asked).toHaveLength(1);
    expect(result.ran).toBe(true);
    expect(result.canUseToolCalls).toEqual([]);
  }, 180_000);

  it("lets an allow-listed safe command run with no card and no question", async () => {
    const result = await runTurn("gh pr view 999", "rejected");
    expect(result.asked).toEqual([]);
    expect(result.ran).toBe(true);
    expect(result.canUseToolCalls).toEqual([]);
  }, 180_000);
});
