// The terminal side of LotusBot's approval gate (ADR-0070 §9). A chat LotusBot started keeps Bash,
// the user's permission mode and their allow rules; only a command on the list below goes to the
// same approval card as a risky Lotus tool, decided in Rust (`chat_runtime/gate.rs`). A PreToolUse
// hook, because it runs before allow rules and in every mode (probed on the SDK path 2026-12-06).
// Matching is best-effort by design: a disguised command can slip through. #387 completes the list.

import { execFileSync } from "node:child_process";

import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";

interface RiskyCommandRule {
  /** What the card says would happen. */
  title: string;
  pattern: RegExp;
  /** Only risky in this case too (e.g. a merge only into a protected branch). */
  when?: (command: string, context: CommandContext) => boolean;
}

export interface CommandContext {
  /** The branch checked out where the command runs, when known. */
  branch: string | null;
}

// A command word anywhere in the line: at the start, after `&&`, `;`, `|`, `$(`, an `env X=1`
// prefix or a path (`/usr/bin/gh`), but not inside another word (`my-gh`, `ghpr`).
const at = String.raw`(?:^|[^\w-])`;
// git's own options before the subcommand: `git -C repo push`, `git --no-pager merge`.
const gitOpts = String.raw`\s+(?:-C\s+\S+\s+|-c\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*`;
const git = (sub: string) => new RegExp(`${at}git${gitOpts}${sub}`);
const PROTECTED = /^(?:main|master|trunk|develop|release(?:[/-].*)?)$/;
const SWITCH_TO_PROTECTED = new RegExp(`${at}git${gitOpts}(?:checkout|switch)\\s+(?:main|master|trunk|develop|release\\S*)\\b`);
const OUTSIDE_HOSTS = /(?:slack\.com|hooks\.slack|notion\.so|notion\.com|api\.notion)/i;

/** The one list of risky commands (ADR-0070 §9). Each entry has a test; matching is best-effort. */
export const RISKY_COMMANDS: readonly RiskyCommandRule[] = [
  { title: "Merge a pull request", pattern: new RegExp(`${at}gh\\s+pr\\s+merge\\b`) },
  {
    title: "Merge into a protected branch",
    pattern: git(String.raw`merge\b(?!-)`),
    when: (command, { branch }) =>
      !/\bmerge\s+--abort\b/.test(command) && ((branch !== null && PROTECTED.test(branch)) || SWITCH_TO_PROTECTED.test(command)),
  },
  { title: "Push to a remote", pattern: git(String.raw`push\b`) },
  { title: "Delete a branch", pattern: git(String.raw`branch\s+(?:\S+\s+)*(?:-D\b|--delete\s+--force\b|-d\s+-f\b)`) },
  { title: "Throw away uncommitted work", pattern: git(String.raw`reset\s+(?:\S+\s+)*--hard\b`) },
  {
    title: "Delete files recursively",
    pattern: new RegExp(`${at}rm\\s+(?:-{1,2}[\\w-]+\\s+)*(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?:\\s|$)`),
  },
  { title: "Comment on or review a pull request", pattern: new RegExp(`${at}gh\\s+pr\\s+(?:comment|review)\\b`) },
  {
    title: "Send to Slack or Notion",
    pattern: new RegExp(`${at}(?:curl|wget|http|https|xh)\\b`),
    when: (command) => OUTSIDE_HOSTS.test(command),
  },
  // Lotus's own connection file: with it a command could call Lotus around this gate.
  { title: "Call Lotus directly", pattern: /lotus-mcp-ipc/ },
];

/** The card title for a risky command, or null when it runs as usual. */
export function riskyCommand(command: string, context: CommandContext = { branch: null }): string | null {
  return RISKY_COMMANDS.find((rule) => rule.pattern.test(command) && (!rule.when || rule.when(command, context)))?.title ?? null;
}

/** The checked-out branch in `cwd`, or null (not a repo, detached, git missing). */
export function currentBranch(cwd: string): string | null {
  try {
    const name = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    return name && name !== "HEAD" ? name : null;
  } catch {
    return null;
  }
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
