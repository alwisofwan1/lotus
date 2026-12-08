import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { currentBranch, riskyCommand } from "../../../core/risky-commands.js";
import type { GateAsk } from "../structured/bridges/claude/approval-host.js";
import { GATE_HOOK_TIMEOUT_SECS, GATE_SOCKET_ENV } from "../structured/bridges/claude/gate-hook.js";

// LotusBot's gate in a Codex chat this host runs (#398, ADR-0070 §9). As on the desktop (#394), Codex
// runs only a hook in `hooks.json` the user trusted, so the host registers a script there; until it
// is trusted, Codex's own approval requests stand in for it.

/** Where this host keeps its gate script, and the `hooks.json` Codex reads. */
export interface CodexGateFiles {
  scriptPath: string;
  hooksPath: string;
}

const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

const DENY = JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "Lotus could not show the approval card, so this command did not run.",
  },
});

/** Every other Codex session on the machine has no socket and exits at once; a gate that cannot answer refuses. */
export function gateScript(self: { command: string; args: string[] }): string {
  return [
    "#!/bin/sh",
    "# Lotus Host Codex approval gate: managed by Lotus Host, do not edit.",
    `[ -n "$${GATE_SOCKET_ENV}" ] || exit 0`,
    `${[self.command, ...self.args].map(quote).join(" ")} && exit 0`,
    `printf '%s\\n' ${quote(DENY)}`,
    "exit 0",
    "",
  ].join("\n");
}

type Group = { hooks?: Array<{ command?: unknown }> };
const mentions = (group: unknown, needle: string): boolean =>
  ((group as Group | null)?.hooks ?? []).some((h) => typeof h.command === "string" && h.command.includes(needle));

/** Adds the gate's `PreToolUse` group, in place when it is there: Codex keys trust by position. */
export function applyGateHook(root: unknown, scriptPath: string): Record<string, unknown> {
  const out = (root !== null && typeof root === "object" && !Array.isArray(root) ? { ...root } : {}) as Record<string, unknown>;
  const hooks = (out["hooks"] !== null && typeof out["hooks"] === "object" ? { ...(out["hooks"] as object) } : {}) as Record<string, unknown>;
  const groups = Array.isArray(hooks["PreToolUse"]) ? [...(hooks["PreToolUse"] as unknown[])] : [];
  const entry = { matcher: "Bash", hooks: [{ type: "command", command: `"${scriptPath}"`, timeout: GATE_HOOK_TIMEOUT_SECS }] };
  const found = groups.findIndex((g) => mentions(g, scriptPath));
  const at = found < 0 ? groups.length : found;
  groups[at] = entry;
  hooks["PreToolUse"] = groups.filter((g, i) => i === at || !mentions(g, scriptPath));
  out["hooks"] = hooks;
  return out;
}

/** Writes the script and its `hooks.json` entry, touching neither when already right (a rewrite untrusts it). */
export function installGateHook(files: CodexGateFiles, self: { command: string; args: string[] }): void {
  const script = gateScript(self);
  if (!existsSync(files.scriptPath) || readFileSync(files.scriptPath, "utf8") !== script) {
    mkdirSync(dirname(files.scriptPath), { recursive: true });
    writeFileSync(files.scriptPath, script, { mode: 0o755 });
    chmodSync(files.scriptPath, 0o755);
  }
  const before = existsSync(files.hooksPath) ? readFileSync(files.hooksPath, "utf8") : "{}";
  // An unreadable file is the user's: refusing beats overwriting their hooks.
  const parsed: unknown = JSON.parse(before);
  const applied = applyGateHook(parsed, files.scriptPath);
  if (JSON.stringify(applied) === JSON.stringify(parsed)) return;
  mkdirSync(dirname(files.hooksPath), { recursive: true });
  writeFileSync(files.hooksPath, `${JSON.stringify(applied, null, 2)}\n`);
}

/** Whether `hooks/list` shows the gate as a hook Codex will run here. */
export function gateHookTrusted(listed: unknown, scriptPath: string): boolean {
  const entries = Array.isArray(listed) ? listed : ((listed as { data?: unknown } | null)?.data ?? []);
  if (!Array.isArray(entries)) return false;
  return (entries as Array<{ hooks?: Array<Record<string, unknown>> }>).some((entry) =>
    (entry.hooks ?? []).some(
      (hook) =>
        hook["eventName"] === "preToolUse" &&
        typeof hook["command"] === "string" &&
        hook["command"].includes(scriptPath) &&
        hook["trustStatus"] === "trusted" &&
        hook["enabled"] !== false,
    ),
  );
}

/** The command inside Codex's `/bin/zsh -lc '…'` wrapper, as the card should show it. */
export function unwrapShell(command: string): string {
  const m = /^\S*\/(?:ba|z)?sh -l?c ([\s\S]*)$/.exec(command);
  if (!m || m[1] === undefined) return command;
  const inner = m[1];
  if (/^'[\s\S]*'$/.test(inner)) return inner.slice(1, -1).replace(/'\\''/g, "'");
  if (/^"[\s\S]*"$/.test(inner)) return inner.slice(1, -1).replace(/\\"/g, '"');
  return inner;
}

/**
 * Before the hook is trusted: the card for a risky command, and an accept for the rest when the
 * chat's own mode would never have asked. Null leaves the request to the ordinary permission part.
 */
export async function fallbackDecision(
  params: unknown,
  fullAccess: boolean,
  ask: (gate: GateAsk) => Promise<boolean>,
  branchOf: (cwd: string) => string | null = currentBranch,
): Promise<"accept" | "decline" | null> {
  const p = (params ?? {}) as { command?: unknown; cwd?: unknown; reason?: unknown };
  const command = unwrapShell(typeof p.command === "string" ? p.command : "");
  const title = riskyCommand(command, { branch: typeof p.cwd === "string" ? branchOf(p.cwd) : null });
  if (title !== null) {
    const reason = typeof p.reason === "string" && p.reason.trim() !== "" ? { reason: p.reason } : {};
    return (await ask({ title, target: command, ...reason })) ? "accept" : "decline";
  }
  return fullAccess ? "accept" : null;
}
