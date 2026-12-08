// The one list of risky terminal commands for LotusBot's approval gate (ADR-0070 §9). The desktop
// chat bridge and this host's gate hook both read it, so a local and a remote chat agree.
// Matching is best-effort by design: a disguised command can slip through.

import { execFileSync } from "node:child_process";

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
