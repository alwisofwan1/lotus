// The terminal side of LotusBot's approval gate (ADR-0070 §9). A chat LotusBot started keeps Bash,
// the user's permission mode and their allow rules; only a command on the list below goes to the
// same approval card as a risky Lotus tool, decided in Rust (`chat_runtime/gate.rs`). A PreToolUse
// hook, because it runs before allow rules and in every mode (probed on the SDK path 2026-12-06).
// Matching is best-effort by design: a disguised command can slip through. #387 completes the list.

import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";

interface RiskyCommandRule {
  /** What the card says would happen. */
  title: string;
  pattern: RegExp;
}

/** The one list of risky commands. Each entry has a test. */
export const RISKY_COMMANDS: readonly RiskyCommandRule[] = [
  // Anywhere in the line, so `env X=1 gh …`, `cd repo && gh …` and `/usr/bin/gh …` are caught too.
  { title: "Merge a pull request", pattern: /(?:^|[^\w-])gh\s+pr\s+merge\b/ },
];

/** The card title for a risky command, or null when it runs as usual. */
export function riskyCommand(command: string): string | null {
  return RISKY_COMMANDS.find((rule) => rule.pattern.test(command))?.title ?? null;
}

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
 * The hook for a chat under LotusBot: a risky Bash command waits for the card. Approve runs it
 * without a second question; anything else denies it with words the agent can read.
 */
export function gateHooks(threadId: string, askGate: (ask: GateAsk) => Promise<GateAnswer>): HookCallbackMatcher[] {
  return [
    {
      matcher: "Bash",
      hooks: [
        async (input) => {
          if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Bash") return {};
          const tool = (input.tool_input ?? {}) as { command?: unknown; description?: unknown };
          const command = typeof tool.command === "string" ? tool.command : "";
          const title = riskyCommand(command);
          if (!title) return {};
          const answer = await askGate({
            threadId,
            toolName: "Bash",
            title,
            target: command,
            reason: typeof tool.description === "string" && tool.description.trim() ? tool.description : null,
          }).catch((error: Error): GateAnswer => ({ verdict: "rejected", message: `The approval gate failed (${error.message}); the command did not run.` }));
          if (answer.verdict === "notGated") return {};
          return answer.verdict === "approved"
            ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Approved on the approval card" } }
            : {
                hookSpecificOutput: {
                  hookEventName: "PreToolUse",
                  permissionDecision: "deny",
                  permissionDecisionReason: answer.message ?? "Not approved; the command did not run.",
                },
              };
        },
      ],
    },
  ];
}
