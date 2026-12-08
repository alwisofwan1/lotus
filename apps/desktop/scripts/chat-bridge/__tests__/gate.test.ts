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
  const cases: Array<[string, string[]]> = [
    ["Merge a pull request", ["gh pr merge 412 --squash", "gh  pr   merge", "env GH_TOKEN=x gh pr merge 1", "cd acme-web && gh pr merge 412", "/opt/homebrew/bin/gh pr merge 3"]],
    ["Push to a remote", ["git push", "git push --force origin main", "git  push", "git -C acme-web push", "bun run test && git push origin HEAD", "env GIT_TRACE=1 git push"]],
    ["Delete files recursively", ["rm -rf build", "rm -r dist", "rm -fr node_modules", "rm -f -r out", "rm --recursive tmp", "cd x; rm -R y"]],
    ["Delete a branch", ["git branch -D old", "git branch --delete --force old", "git  branch  -D  a b"]],
    ["Throw away uncommitted work", ["git reset --hard", "git reset --hard HEAD~1", "git stash && git reset --hard origin/main"]],
    ["Comment on or review a pull request", ["gh pr comment 412 --body hi", "gh pr review 412 --approve", "env X=1 gh  pr  review 3"]],
    ["Send to Slack or Notion", ["curl -X POST https://hooks.slack.com/services/T/B/C -d @msg.json", "curl https://api.notion.com/v1/pages", "http POST slack.com/api/chat.postMessage", "wget https://www.notion.so/x"]],
    ["Call Lotus directly", ["cat ~/.lotus/lotus-mcp-ipc.json", "jq -r .secret ~/.lotus-dev/lotus-mcp-ipc.json"]],
  ];
  for (const [title, commands] of cases) {
    it(`catches: ${title}`, () => {
      for (const command of commands) expect(riskyCommand(command), command).toBe(title);
    });
  }

  it("catches a merge only into a protected branch", () => {
    expect(riskyCommand("git merge feature", { branch: "main" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git merge feature", { branch: "release/2.1" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git checkout main && git merge feature", { branch: "feature" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git merge main", { branch: "lotus/fix-tests" })).toBeNull();
    expect(riskyCommand("git merge --abort", { branch: "main" })).toBeNull();
    expect(riskyCommand("git merge-base main HEAD", { branch: "main" })).toBeNull();
  });

  it("asks about a risky command inside quotes too: an extra card beats letting `bash -c '…'` through", () => {
    expect(riskyCommand("bash -c 'rm -rf build'")).toBe("Delete files recursively");
    expect(riskyCommand("git commit -m 'note: rm -rf is risky'")).toBe("Delete files recursively");
  });

  it("lets ordinary commands through: status, tests, builds, reads", () => {
    for (const command of [
      "git status",
      "git diff --stat",
      "git log --oneline -5",
      "bun run test",
      "cargo build",
      "npm run build",
      "gh pr view 412",
      "gh pr list",
      "rm file.txt",
      "rm -f stale.log",
      "git branch -d merged",
      "git reset HEAD file.ts",
      "curl https://example.com",
      "my-gh pr merge",
      "echo ghpr merge",
      "git pushd",
    ]) {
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

describe("gateHooks and the branch", () => {
  it("asks git for the branch only for a merge, in the command's folder", async () => {
    const branchOf = vi.fn(() => "main");
    const askGate = vi.fn(async (): Promise<GateAnswer> => ({ verdict: "rejected", message: "no" }));
    const hook = gateHooks("child-1", askGate, branchOf)[0].hooks[0];
    const run = (command: string) =>
      hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, tool_use_id: "u", session_id: "s", transcript_path: "", cwd: "/repo" } as never, "u", {
        signal: new AbortController().signal,
      });
    expect(await run("bun run test")).toEqual({});
    expect(branchOf).not.toHaveBeenCalled();
    expect(await run("git merge feature")).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(branchOf).toHaveBeenCalledWith("/repo");
    expect(askGate).toHaveBeenCalledWith(expect.objectContaining({ title: "Merge into a protected branch", target: "git merge feature" }));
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
