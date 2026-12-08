import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexGate, fallbackAnswer, gateHookTrusted, hookAnswer, unwrapShell } from "../codex-gate";
import type { GateAnswer } from "../gate";

const pre = (command: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command },
  cwd: "/repo",
  ...extra,
});
const answering = (verdict: GateAnswer["verdict"], message: string | null = null) => vi.fn(async (): Promise<GateAnswer> => ({ verdict, message }));

describe("hookAnswer (what codex-gate.sh prints)", () => {
  it("says nothing for a safe command and never asks", async () => {
    const ask = answering("approved");
    expect(await hookAnswer("c1", pre("git status"), ask)).toEqual({});
    expect(await hookAnswer("c1", { ...pre("git push"), tool_name: "apply_patch" }, ask)).toEqual({});
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks about a risky command and stays silent once approved, so Codex runs it in the chat's own mode", async () => {
    const ask = answering("approved");
    expect(await hookAnswer("c1", pre("git push -u origin main"), ask)).toEqual({});
    expect(ask).toHaveBeenCalledWith({ threadId: "c1", toolName: "Bash", title: "Push to a remote", target: "git push -u origin main", reason: null });
  });

  it("refuses with Lotus's words on reject, timeout or no window", async () => {
    for (const verdict of ["rejected", "timedOut", "noUi"] as const) {
      const out = await hookAnswer("c1", pre("rm -rf build"), answering(verdict, `said ${verdict}`));
      expect(out).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `said ${verdict}` } });
    }
  });
});

describe("CodexGate (the endpoint the hook posts to)", () => {
  let gate: CodexGate | null = null;
  afterEach(() => gate?.close());

  const post = (url: string, token: string, body: unknown) =>
    fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

  it("answers a registered chat's hook, and nobody else", async () => {
    const ask = answering("rejected", "Rejected on the card");
    gate = new CodexGate(ask, "/Users/x/.lotus/codex-gate.sh");
    const env = await gate.envFor("chat-1");
    expect(env.LOTUS_CODEX_GATE_SCRIPT).toBe("/Users/x/.lotus/codex-gate.sh");
    expect(env.LOTUS_CODEX_GATE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/gate\/chat-1$/);

    const refused = await post(env.LOTUS_CODEX_GATE_URL, env.LOTUS_CODEX_GATE_TOKEN, pre("gh pr merge 4"));
    expect(refused.status).toBe(200);
    expect(await refused.json()).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "Rejected on the card" } });
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ threadId: "chat-1", title: "Merge a pull request" }));

    // A wrong token, or a chat the bridge does not gate, gets an error: the hook's curl then denies.
    expect((await post(env.LOTUS_CODEX_GATE_URL, "wrong", pre("git push"))).status).toBe(403);
    expect((await post(env.LOTUS_CODEX_GATE_URL.replace("chat-1", "chat-2"), env.LOTUS_CODEX_GATE_TOKEN, pre("git push"))).status).toBe(404);
    gate.forget("chat-1");
    expect((await post(env.LOTUS_CODEX_GATE_URL, env.LOTUS_CODEX_GATE_TOKEN, pre("git push"))).status).toBe(404);
  });

  it("holds the hook's request while the card waits", async () => {
    let click!: (answer: GateAnswer) => void;
    gate = new CodexGate(() => new Promise<GateAnswer>((resolve) => (click = resolve)), "/s");
    const env = await gate.envFor("chat-1");
    const pending = post(env.LOTUS_CODEX_GATE_URL, env.LOTUS_CODEX_GATE_TOKEN, pre("git push"));
    await new Promise((r) => setTimeout(r, 50));
    click({ verdict: "approved", message: null });
    expect(await (await pending).json()).toEqual({});
  });
});

describe("gateHookTrusted (hooks/list)", () => {
  const listed = (trustStatus: string, command = '"/Users/x/.lotus/codex-gate.sh"', enabled = true) => ({
    data: [{ cwd: "/repo", errors: [], warnings: [], hooks: [{ eventName: "preToolUse", command, trustStatus, enabled, source: "user" }] }],
  });
  it("is true only for this instance's gate, trusted and enabled", () => {
    const script = "/Users/x/.lotus/codex-gate.sh";
    expect(gateHookTrusted(listed("trusted"), script)).toBe(true);
    expect(gateHookTrusted(listed("untrusted"), script)).toBe(false);
    expect(gateHookTrusted(listed("modified"), script)).toBe(false);
    expect(gateHookTrusted(listed("trusted", '"/Users/x/.lotus-dev/codex-gate.sh"'), script)).toBe(false);
    expect(gateHookTrusted(listed("trusted", undefined, false), script)).toBe(false);
    expect(gateHookTrusted(null, script)).toBe(false);
  });
});

describe("fallbackAnswer (before the hook is trusted)", () => {
  it("gives a risky command the card and decides the rest by the chat's mode", async () => {
    expect(await fallbackAnswer("c1", { command: "git push", cwd: "/repo" }, true, answering("approved"))).toEqual({ decision: "accept" });
    expect(await fallbackAnswer("c1", { command: "git push", cwd: "/repo" }, true, answering("rejected"))).toEqual({ decision: "decline" });
    const ask = answering("approved");
    expect(await fallbackAnswer("c1", { command: "bun run test", cwd: "/repo" }, true, ask)).toEqual({ decision: "accept" });
    expect(await fallbackAnswer("c1", { command: "bun run test", cwd: "/repo" }, false, ask)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it("shows the card the command, not the shell Codex wraps it in", async () => {
    const ask = answering("rejected");
    expect(await fallbackAnswer("c1", { command: "/bin/zsh -lc 'git push -u origin main --dry-run'", cwd: "/repo" }, true, ask)).toEqual({ decision: "decline" });
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ target: "git push -u origin main --dry-run" }));
    expect(unwrapShell(`/bin/zsh -lc "printf 'hi' > a"`)).toBe("printf 'hi' > a");
    expect(unwrapShell("/bin/bash -c ls")).toBe("ls");
    expect(unwrapShell("git status")).toBe("git status");
  });
});
