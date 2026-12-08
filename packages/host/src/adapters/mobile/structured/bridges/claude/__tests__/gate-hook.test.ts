import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ApprovalHost, type ApprovalAnswer, type GateAsk } from "../approval-host.js";
import { GATE_HOOK_FLAG, GATE_HOOK_TIMEOUT_SECS, gateHookAnswer, gateHookSettings, runGateHook } from "../gate-hook.js";

const pre = (command: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command },
  cwd: "/repo",
  ...extra,
});
const noBranch = () => null;

describe("gateHookSettings", () => {
  it("registers this host, re-invoked with the flag, as a Bash PreToolUse hook that outlasts the card", () => {
    const settings = JSON.parse(gateHookSettings("/opt/lotus host/bin", ["/opt/lotus host/bin"])) as {
      hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string; timeout: number }> }> };
    };
    const [group] = settings.hooks.PreToolUse;
    expect(group?.matcher).toBe("Bash");
    expect(group?.hooks[0]?.command).toBe(`'/opt/lotus host/bin' '${GATE_HOOK_FLAG}'`);
    expect(group?.hooks[0]?.timeout).toBe(GATE_HOOK_TIMEOUT_SECS);
    expect(GATE_HOOK_TIMEOUT_SECS).toBeGreaterThan(30 * 60);
  });

  it("passes the script to a runtime that runs a bundled host", () => {
    const settings = gateHookSettings("/usr/bin/node", ["/usr/bin/node", "/srv/lotus-remote.mjs"]);
    expect(settings).toContain(`'/usr/bin/node' '/srv/lotus-remote.mjs' '${GATE_HOOK_FLAG}'`);
  });
});

describe("gateHookAnswer", () => {
  it("says nothing for a safe command and never asks", async () => {
    const ask = vi.fn();
    expect(await gateHookAnswer(pre("git status"), ask, noBranch)).toEqual({});
    expect(await gateHookAnswer({ ...pre("git push"), tool_name: "Edit" }, ask, noBranch)).toEqual({});
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks about a risky command and stays silent once allowed", async () => {
    const ask = vi.fn(async () => ({ behavior: "allow" }));
    expect(await gateHookAnswer(pre("git push -u origin main", { tool_input: { command: "git push -u origin main", description: "Publish" } }), ask, noBranch)).toEqual({});
    expect(ask).toHaveBeenCalledWith({ title: "Push to a remote", target: "git push -u origin main", reason: "Publish" });
  });

  it("refuses with the card's words", async () => {
    const out = await gateHookAnswer(pre("rm -rf build"), async () => ({ behavior: "deny", message: "Rejected on the card" }), noBranch);
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Rejected on the card" } });
  });

  it("reads the branch where the command runs", async () => {
    const ask = vi.fn(async () => ({ behavior: "allow" }));
    await gateHookAnswer(pre("git merge feature"), ask, () => "main");
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: "Merge into a protected branch" }));
  });
});

describe("runGateHook against a cell's socket", () => {
  const hosts: ApprovalHost[] = [];
  afterEach(() => {
    for (const h of hosts.splice(0)) h.close();
  });
  const host = (onGate?: (ask: GateAsk) => Promise<ApprovalAnswer>) => {
    const h = new ApprovalHost({ paneId: "ss-gate", onRequest: async () => ({ behavior: "deny", message: "no" }), ...(onGate ? { onGate } : {}) });
    hosts.push(h);
    return h;
  };
  const run = async (socketPath: string | undefined, payload: unknown) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let printed = "";
    output.on("data", (chunk: Buffer) => (printed += chunk.toString()));
    input.end(JSON.stringify(payload));
    await runGateHook({ input, output, socketPath });
    return JSON.parse(printed) as Record<string, unknown>;
  };

  it("waits for the cell's answer, and prints the refusal", async () => {
    const onGate = vi.fn(async (): Promise<ApprovalAnswer> => ({ behavior: "deny", message: "Rejected on the card" }));
    const h = host(onGate);
    expect(await run(h.socketPath, pre("git push"))).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "Rejected on the card" } });
    expect(onGate).toHaveBeenCalledWith({ title: "Push to a remote", target: "git push" });
  });

  it("prints nothing once the cell allows it", async () => {
    const h = host(async () => ({ behavior: "allow" }));
    expect(await run(h.socketPath, pre("git push"))).toEqual({});
  });

  it("refuses when the cell is not gated, or nobody listens", async () => {
    expect(await run(host().socketPath, pre("git push"))).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "This chat has no approval gate." } });
    expect(await run(undefined, pre("git push"))).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("lets a safe command run without touching the socket", async () => {
    expect(await run(undefined, pre("bun run test"))).toEqual({});
  });
});
