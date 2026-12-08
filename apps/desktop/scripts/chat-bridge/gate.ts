// The terminal side of LotusBot's approval gate (ADR-0070 §9). A chat LotusBot started keeps Bash,
// the user's permission mode and their allow rules; only a command on the shared list
// (`packages/host/src/core/risky-commands.ts`, also read by remote chats) goes to the same approval
// card as a risky Lotus tool, decided in Rust (`chat_runtime/gate.rs`). A PreToolUse hook, because
// it runs before allow rules and in every mode (probed on the SDK path 2026-12-06).

import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";

export { RISKY_COMMANDS, currentBranch, riskyCommand, type CommandContext } from "../../../../packages/host/src/core/risky-commands";
import { currentBranch, riskyCommand } from "../../../../packages/host/src/core/risky-commands";

export interface GateAsk {
  threadId: string;
  toolName: string;
  title: string;
  target: string;
  reason: string | null;
}

export interface GateAnswer {
  verdict: "approved" | "notGated" | "rejected" | "timedOut" | "noUi";
  message: string | null;
}

const VERDICTS: readonly GateAnswer["verdict"][] = ["approved", "notGated", "rejected", "timedOut", "noUi"];

/** The host's answer to `gate/request`. Anything unreadable, or an error, refuses: never runs by default. */
export function gateAnswerOf(result: unknown, error: string | null): GateAnswer {
  if (error !== null) return { verdict: "rejected", message: `The approval gate failed (${error}); the command did not run.` };
  const answer = (result ?? {}) as { verdict?: unknown; message?: unknown };
  const verdict = VERDICTS.find((v) => v === answer.verdict);
  if (!verdict) return { verdict: "rejected", message: "Lotus sent an unreadable approval; the command did not run." };
  return { verdict, message: typeof answer.message === "string" ? answer.message : null };
}

/**
 * Asks the card about one Bash command when it is risky. Null when it runs as usual (not on the
 * list, or Lotus does not gate this chat). A failed ask refuses: never runs by default.
 */
export async function askAboutCommand(
  threadId: string,
  command: string,
  description: string | null,
  cwd: string | null,
  askGate: (ask: GateAsk) => Promise<GateAnswer>,
  branchOf: (cwd: string) => string | null = currentBranch,
): Promise<GateAnswer | null> {
  // The branch only matters to a merge, so git is asked only then.
  const branch = /\bmerge\b/.test(command) && cwd ? branchOf(cwd) : null;
  const title = riskyCommand(command, { branch });
  if (!title) return null;
  const answer = await askGate({ threadId, toolName: "Bash", title, target: command, reason: description?.trim() ? description : null }).catch(
    (error: Error): GateAnswer => ({ verdict: "rejected", message: `The approval gate failed (${error.message}); the command did not run.` }),
  );
  return answer.verdict === "notGated" ? null : answer;
}

/** A PreToolUse hook's refusal, in the shape both Claude and Codex read. */
export function denyOutput(answer: GateAnswer): { hookSpecificOutput: Record<string, string> } {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: answer.message ?? "Not approved; the command did not run.",
    },
  };
}

/**
 * The hook for a chat under LotusBot: a risky Bash command waits for the card. Approve runs it
 * without a second question; anything else denies it with words the agent can read.
 */
export function gateHooks(
  threadId: string,
  askGate: (ask: GateAsk) => Promise<GateAnswer>,
  branchOf: (cwd: string) => string | null = currentBranch,
): HookCallbackMatcher[] {
  return [
    {
      matcher: "Bash",
      hooks: [
        async (input) => {
          if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Bash") return {};
          const tool = (input.tool_input ?? {}) as { command?: unknown; description?: unknown };
          const command = typeof tool.command === "string" ? tool.command : "";
          const description = typeof tool.description === "string" ? tool.description : null;
          const cwd = typeof input.cwd === "string" ? input.cwd : null;
          const answer = await askAboutCommand(threadId, command, description, cwd, askGate, branchOf);
          if (!answer) return {};
          return answer.verdict === "approved"
            ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Approved on the approval card" } }
            : denyOutput(answer);
        },
      ],
    },
  ];
}
