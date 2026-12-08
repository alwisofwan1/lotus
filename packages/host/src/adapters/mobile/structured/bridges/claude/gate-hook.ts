import type { Readable, Writable } from "node:stream";

import { currentBranch, riskyCommand } from "../../../../../core/risky-commands.js";
import type { GateAsk } from "./approval-host.js";
import { askSocket, type SocketAnswer } from "./approval-server.js";
import { selfInvocation } from "./approval-script.js";

// LotusBot's gate in a chat this host runs (#395, ADR-0070 §9): a `--settings` PreToolUse hook, run
// before allow rules and in bypass mode (probed 2026-12-08). A risky command waits on the cell's socket.
/** The hook is this host re-invoked with this flag. */
export const GATE_HOOK_FLAG = "--gate-hook";
/** Where the hook finds its cell's approval socket; set on the runner, which the hook inherits. */
export const GATE_SOCKET_ENV = "LOTUS_GATE_SOCKET";
/** A little past the desktop card's 30 minutes: a desktop that never answers (asleep, gone) refuses here. */
export const GATE_HOLD_MS = 31 * 60_000;
/** Past the desktop card's own 30 minutes, so the card's timeout is the one that answers. */
export const GATE_HOOK_TIMEOUT_SECS = 1900;

const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** The `--settings` value that registers the hook for one runner. */
export function gateHookSettings(execPath: string, argv: readonly string[]): string {
  const self = selfInvocation(execPath, argv, GATE_HOOK_FLAG);
  const command = [self.command, ...self.args].map(quote).join(" ");
  return JSON.stringify({
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command, timeout: GATE_HOOK_TIMEOUT_SECS }] }] },
  });
}

/** What the hook prints for one PreToolUse payload: nothing to let it run, or a refusal. */
export async function gateHookAnswer(
  payload: unknown,
  ask: (gate: GateAsk) => Promise<SocketAnswer>,
  branchOf: (cwd: string) => string | null = currentBranch,
): Promise<Record<string, unknown>> {
  const input = (payload ?? {}) as { hook_event_name?: unknown; tool_name?: unknown; tool_input?: { command?: unknown; description?: unknown }; cwd?: unknown };
  if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Bash") return {};
  const command = typeof input.tool_input?.command === "string" ? input.tool_input.command : "";
  const branch = typeof input.cwd === "string" ? branchOf(input.cwd) : null;
  const title = riskyCommand(command, { branch });
  if (title === null) return {};
  const description = input.tool_input?.description;
  const answer = await ask({ title, target: command, ...(typeof description === "string" && description.trim() !== "" ? { reason: description } : {}) });
  if (answer.behavior === "allow") return {};
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: answer.message ?? "Lotus refused this command.",
    },
  };
}

export interface GateHookIo {
  input: Readable;
  output: Writable;
  socketPath: string | undefined;
}

/** The hook process: one payload on stdin, one answer on stdout. Unreadable input lets it run, as Claude would without a hook. */
export async function runGateHook(io: GateHookIo): Promise<void> {
  let text = "";
  for await (const chunk of io.input) text += String(chunk);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = undefined;
  }
  const answer = await gateHookAnswer(payload, (gate) => askSocket(io.socketPath, { gate }));
  io.output.write(JSON.stringify(answer));
}
