import { tauriInvoke } from "@/lib/tauri/runtime";
import type { GitRepoStatus } from "@/lib/tauri/project-files";

/** Why the code that "Add to project" writes could be hard to take back. */
export type GitRisk = "no-git" | "changes" | "unknown";

/** A folder that answers slower than this must not hold the button. */
const WAIT_MS = 4_000;

/** Asks git about the project. Null when a commit holds everything. */
export async function gitRisk(cwd: string): Promise<GitRisk | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<GitRisk>((resolve) => { timer = setTimeout(() => resolve("unknown"), WAIT_MS); });
  // Not `getGitRepoStatus`: it answers null both for "no git" and for "could not look".
  const asked = tauriInvoke<GitRepoStatus>("git_repo_status", { projectPath: cwd }).then(
    (status): GitRisk | null => (status.hasChanges ? "changes" : null),
    (error: unknown): GitRisk => (/not a git repository/i.test(error instanceof Error ? error.message : String(error)) ? "no-git" : "unknown"),
  );
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export const RISK_WORDS: Record<GitRisk, string> = {
  "no-git": "This project does not use git. Undo on the Board does not bring your code back.",
  changes: "You have changes that are not committed. The new code will mix with them, and Undo on the Board does not take it out.",
  unknown: "Lotus could not check git here. Undo on the Board does not bring your code back.",
};
