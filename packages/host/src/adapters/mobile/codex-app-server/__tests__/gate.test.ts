import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { applyGateHook, fallbackDecision, gateHookTrusted, gateScript, installGateHook, unwrapShell } from "../gate.js";

const SCRIPT = "/state/host-codex-gate.sh";
const ours = { matcher: "Bash", hooks: [{ type: "command", command: `"${SCRIPT}"`, timeout: 1900 }] };
const theirs = { hooks: [{ type: "command", command: "\"/x/codex-hook.sh\" PreToolUse", timeout: 10 }] };

describe("gateScript (what Codex runs before each Bash call)", () => {
  const run = (script: string, env: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "codex-gate-"));
    const path = join(dir, "gate.sh");
    writeFileSync(path, script, { mode: 0o755 });
    return execFileSync(path, { env: { PATH: "/usr/bin:/bin", ...env }, input: "{}" }).toString();
  };

  it("lets every other Codex session on the machine pass without starting the host", () => {
    expect(run(gateScript({ command: "/bin/false", args: [] }), {})).toBe("");
  });

  it("asks the host in a gated chat, and refuses when the host cannot answer", () => {
    expect(run(gateScript({ command: "/bin/echo", args: ["--gate-hook"] }), { LOTUS_GATE_SOCKET: "/s" })).toBe("--gate-hook\n");
    const refused = JSON.parse(run(gateScript({ command: "/bin/false", args: [] }), { LOTUS_GATE_SOCKET: "/s" })) as Record<string, Record<string, string>>;
    expect(refused["hookSpecificOutput"]?.["permissionDecision"]).toBe("deny");
  });
});

describe("applyGateHook / installGateHook (hooks.json)", () => {
  it("adds the gate after the user's hooks, and replaces it in place so its trust key keeps its position", () => {
    const added = applyGateHook({ hooks: { PreToolUse: [theirs] } }, SCRIPT);
    expect(added).toEqual({ hooks: { PreToolUse: [theirs, ours] } });
    const stale = { ...ours, hooks: [{ ...ours.hooks[0], timeout: 5 }] };
    expect(applyGateHook({ hooks: { PreToolUse: [stale, theirs, stale] } }, SCRIPT)).toEqual({ hooks: { PreToolUse: [ours, theirs] } });
    expect(applyGateHook(null, SCRIPT)).toEqual({ hooks: { PreToolUse: [ours] } });
  });

  it("writes the script and the entry once, and leaves an unreadable hooks.json alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "codex-gate-install-"));
    const files = { scriptPath: join(dir, "state", "gate.sh"), hooksPath: join(dir, "codex", "hooks.json") };
    installGateHook(files, { command: "/usr/local/bin/lotus-host", args: ["--gate-hook"] });
    expect(statSync(files.scriptPath).mode & 0o777).toBe(0o755);
    const written = readFileSync(files.hooksPath, "utf8");
    expect(JSON.parse(written)).toEqual({ hooks: { PreToolUse: [{ ...ours, hooks: [{ ...ours.hooks[0], command: `"${files.scriptPath}"` }] }] } });
    const at = statSync(files.hooksPath).mtimeMs;
    installGateHook(files, { command: "/usr/local/bin/lotus-host", args: ["--gate-hook"] });
    expect(statSync(files.hooksPath).mtimeMs).toBe(at);

    writeFileSync(files.hooksPath, "{ not json");
    expect(() => installGateHook(files, { command: "/x", args: [] })).toThrow();
    expect(readFileSync(files.hooksPath, "utf8")).toBe("{ not json");
  });
});

describe("gateHookTrusted (hooks/list)", () => {
  const listed = (trustStatus: string, command = `"${SCRIPT}"`, enabled = true) => ({
    data: [{ cwd: "/repo", hooks: [{ eventName: "preToolUse", command, trustStatus, enabled }] }],
  });
  it("is true only for this host's gate, trusted and enabled", () => {
    expect(gateHookTrusted(listed("trusted"), SCRIPT)).toBe(true);
    expect(gateHookTrusted(listed("untrusted"), SCRIPT)).toBe(false);
    expect(gateHookTrusted(listed("trusted", "\"/other/gate.sh\""), SCRIPT)).toBe(false);
    expect(gateHookTrusted(listed("trusted", undefined, false), SCRIPT)).toBe(false);
    expect(gateHookTrusted(null, SCRIPT)).toBe(false);
  });
});

describe("fallbackDecision (before the hook is trusted)", () => {
  it("shows the card the command inside Codex's shell wrapper", async () => {
    const ask = vi.fn(async () => false);
    expect(await fallbackDecision({ command: "/bin/zsh -lc 'git push origin main'", cwd: "/repo" }, true, ask, () => "main")).toBe("decline");
    expect(ask).toHaveBeenCalledWith({ title: "Push to a remote", target: "git push origin main" });
    expect(unwrapShell(`/bin/bash -c "printf 'hi' > a"`)).toBe("printf 'hi' > a");
    expect(unwrapShell("git status")).toBe("git status");
  });

  it("accepts a safe command only where the chat's mode would never have asked", async () => {
    const ask = vi.fn(async () => true);
    expect(await fallbackDecision({ command: "git push" }, false, ask, () => null)).toBe("accept");
    expect(await fallbackDecision({ command: "bun run test" }, true, ask, () => null)).toBe("accept");
    expect(await fallbackDecision({ command: "bun run test" }, false, ask, () => null)).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
