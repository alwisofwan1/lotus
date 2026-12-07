import { describe, expect, it, vi } from "vitest";

import { claudeToolOptions } from "../claude-session";
import { gateAnswerOf, gateHooks, riskyCommand, type GateAnswer, type GateAsk } from "../gate";

const env = { LOTUS_PROFILE_KEY: "lotus" };

function runHook(askGate: (ask: GateAsk) => Promise<GateAnswer>, tool_name: string, tool_input: unknown) {
  const hook = gateHooks("child-1", askGate)[0].hooks[0];
  return hook({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: "u", session_id: "s", transcript_path: "", cwd: "/repo" } as never, "u", {
    signal: new AbortController().signal,
  });
}

describe("riskyCommand", () => {
  it("catches gh pr merge, also with extra spaces, an env prefix, a path or a chain", () => {
    for (const command of [
      "gh pr merge 412 --squash",
      "gh  pr   merge",
      "env GH_TOKEN=x gh pr merge 1",
      "cd acme-web && gh pr merge 412",
      "/opt/homebrew/bin/gh pr merge 3",
      "git fetch; gh pr merge --auto 7",
    ]) {
      expect(riskyCommand(command), command).toBe("Merge a pull request");
    }
  });

  it("lets ordinary commands through, including other gh commands", () => {
    for (const command of ["gh pr view 412", "gh pr list", "bun run test", "git status", "git merge-base main HEAD", "my-gh pr merge", "echo ghpr merge"]) {
      expect(riskyCommand(command), command).toBeNull();
    }
  });
});

describe("gateHooks", () => {
  it("sends a risky command to the gate with the agent's description, and runs it once approved", async () => {
    const askGate = vi.fn(async (): Promise<GateAnswer> => ({ verdict: "approved", message: null }));
    const out = await runHook(askGate, "Bash", { command: "gh pr merge 412", description: "Merge the green PR" });
    expect(askGate).toHaveBeenCalledWith({ threadId: "child-1", toolName: "Bash", title: "Merge a pull request", target: "gh pr merge 412", reason: "Merge the green PR" });
    expect(out).toMatchObject({ hookSpecificOutput: { permissionDecision: "allow" } });
  });

  it("denies with the host's words on reject, timeout or no window", async () => {
    for (const verdict of ["rejected", "timedOut", "noUi"] as const) {
      const out = await runHook(async () => ({ verdict, message: `said ${verdict}` }), "Bash", { command: "gh pr merge 1" });
      expect(out).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `said ${verdict}` } });
    }
  });

  it("denies when the gate itself fails", async () => {
    const out = await runHook(async () => Promise.reject(new Error("bridge closed")), "Bash", { command: "gh pr merge 1" });
    expect(out).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("bridge closed") } });
  });

  it("never asks about a safe command, or any other tool: the user's mode and allow rules decide", async () => {
    const askGate = vi.fn();
    expect(await runHook(askGate, "Bash", { command: "bun run test" })).toEqual({});
    expect(await runHook(askGate, "Write", { file_path: "/repo/a.ts", content: "gh pr merge" })).toEqual({});
    expect(askGate).not.toHaveBeenCalled();
  });
});

describe("gateAnswerOf", () => {
  it("reads the host's verdict and refuses anything it cannot read", () => {
    expect(gateAnswerOf({ verdict: "approved", message: null }, null)).toEqual({ verdict: "approved", message: null });
    expect(gateAnswerOf({ verdict: "timedOut", message: "expired" }, null)).toEqual({ verdict: "timedOut", message: "expired" });
    expect(gateAnswerOf({ verdict: "yes" }, null).verdict).toBe("rejected");
    expect(gateAnswerOf(null, null).verdict).toBe("rejected");
    expect(gateAnswerOf(null, "no such method").message).toContain("no such method");
  });
});

describe("a chat LotusBot started", () => {
  it("gets the gate hook and keeps every tool", () => {
    const options = claudeToolOptions({ lotusbot: "descendant", threadId: "child-1", cwd: "/repo", env, askGate: async () => ({ verdict: "approved", message: null }) });
    expect(options.disallowedTools).toEqual(["mcp__lotus-dev__*"]);
    expect(options.hooks?.PreToolUse).toHaveLength(1);
    expect(options.hooks?.PreToolUse?.[0].matcher).toBe("Bash");
    expect(options.strictMcpConfig).toBeUndefined();
  });

  it("an ordinary chat gets no hook even when the gate is offered", () => {
    const options = claudeToolOptions({ threadId: "t", cwd: "/repo", env, askGate: async () => ({ verdict: "approved", message: null }) });
    expect(options).toEqual({ disallowedTools: ["mcp__lotus-dev__*"] });
  });
});
