import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import type { Git } from "../core/git.js";

// The git a LotusBot child on this machine needs (#397): its own worktree and branch, the base its
// verifier counts commits from, and merge or discard once it is done. The desktop asks; git runs here.

/** Carries the HTTP status the route answers with. */
export class ChatGitError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ChatGitError";
  }
}

export interface ChatGitDeps {
  git: Git;
  /** Where chat worktrees live (`<state dir>/chat-worktrees`); merge and discard act only inside it. */
  worktreesDir: string;
  /** The folders this host offers as projects; a worktree is made only from one of them. */
  projectPaths: () => string[];
}

/** What a child did on its branch, against the branch checked out in the repository's main worktree. */
export interface Delegated {
  branch: string;
  into: string;
  main: string;
  commits: string[];
  uncommitted: number;
}

const inside = (path: string, root: string): boolean => {
  const [p, r] = [resolve(path), resolve(root)];
  return p === r || p.startsWith(r + sep);
};

export function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "task";
}

export class ChatGit {
  constructor(private readonly deps: ChatGitDeps) {}

  /** A worktree and branch made from the repository's HEAD; uncommitted changes are not in it. */
  async worktree(repo: string, title: string): Promise<{ path: string; branch: string; base: string }> {
    if (!this.deps.projectPaths().some((p) => inside(repo, p))) {
      throw new ChatGitError(403, `${repo} is not inside a project on this host`);
    }
    const name = `${slug(title)}-${randomBytes(3).toString("hex")}`;
    const branch = `lotus/d-${name}`;
    const path = join(this.deps.worktreesDir, name);
    mkdirSync(this.deps.worktreesDir, { recursive: true });
    await this.run(repo, ["worktree", "add", "-q", "-b", branch, path, "HEAD"], "git worktree add");
    return { path, branch, base: await this.run(path, ["rev-parse", "HEAD"], "git rev-parse") };
  }

  /** Commits on the worktree's HEAD that `base` lacks. */
  async commitsSince(cwd: string, base: string): Promise<number> {
    this.own(cwd);
    const count = Number(await this.run(cwd, ["rev-list", "--count", `${base}..HEAD`], "git rev-list"));
    if (!Number.isInteger(count)) throw new ChatGitError(409, "git rev-list gave no count");
    return count;
  }

  async delegated(cwd: string): Promise<Delegated> {
    this.own(cwd);
    const listed = await this.run(cwd, ["worktree", "list", "--porcelain"], "git worktree list");
    const main = /^worktree (.+)$/m.exec(listed)?.[1];
    if (main === undefined) throw new ChatGitError(409, "git listed no main worktree");
    const branch = await this.run(cwd, ["branch", "--show-current"], "git branch");
    const into = await this.run(main, ["branch", "--show-current"], "git branch");
    if (branch === "" || into === "") throw new ChatGitError(409, "the worktree or its repository is not on a branch");
    const log = await this.run(main, ["log", "--format=%h %s", `${into}..${branch}`], "git log");
    const status = await this.run(cwd, ["status", "--porcelain"], "git status");
    const lines = (text: string): string[] => text.split("\n").filter((l) => l.trim() !== "");
    return { branch, into, main, commits: lines(log), uncommitted: lines(status).length };
  }

  /** Merges the child's branch with `--no-ff`; a conflict is aborted, never left half-merged. */
  async merge(cwd: string): Promise<{ commit: string; into: string; branch: string }> {
    const d = await this.delegated(cwd);
    if (d.uncommitted > 0) throw new ChatGitError(409, `${d.branch} has ${d.uncommitted} uncommitted files; commit them first`);
    if (d.commits.length === 0) throw new ChatGitError(409, `nothing to merge: ${d.branch} has no commits that ${d.into} lacks`);
    const merged = await this.deps.git(d.main, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${d.branch} into ${d.into}`, d.branch]);
    if (merged.code !== 0) {
      const midway = await this.deps.git(d.main, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
      if (midway.code !== 0) throw new ChatGitError(409, `git merge failed: ${(merged.stderr || merged.stdout).trim()}`);
      const conflicts = await this.deps.git(d.main, ["diff", "--name-only", "--diff-filter=U"]);
      await this.run(d.main, ["merge", "--abort"], "git merge --abort");
      const files = conflicts.stdout.split("\n").filter((l) => l !== "").join(", ");
      throw new ChatGitError(409, `${d.branch} conflicts with ${d.into} in: ${files}. Nothing was merged; ask the agent to rebase onto ${d.into}`);
    }
    return { commit: await this.run(d.main, ["rev-parse", "--short", "HEAD"], "git rev-parse"), into: d.into, branch: d.branch };
  }

  /** Drops the worktree and its branch, unmerged commits and uncommitted files included. */
  async discard(cwd: string): Promise<{ branch: string }> {
    const d = await this.delegated(cwd);
    await this.run(d.main, ["worktree", "remove", "--force", resolve(cwd)], "git worktree remove");
    await this.run(d.main, ["branch", "-D", d.branch], "git branch -D");
    return { branch: d.branch };
  }

  /** Removes a worktree its chat no longer uses, only when no work is lost (patches checked by `git cherry`). */
  async reap(cwd: string): Promise<{ removed: true; branch: string } | { removed: false; kept: string }> {
    const d = await this.delegated(cwd);
    if (d.branch === d.into) return { removed: false, kept: `it is on ${d.into}, the main worktree's branch` };
    if (d.uncommitted > 0) return { removed: false, kept: `${d.uncommitted} uncommitted files` };
    const cherry = await this.run(d.main, ["cherry", d.into, d.branch], "git cherry");
    const unmerged = cherry.split("\n").filter((l) => l.startsWith("+")).length;
    if (unmerged > 0) return { removed: false, kept: `${unmerged} commits not in ${d.into}` };
    await this.run(d.main, ["worktree", "remove", resolve(cwd)], "git worktree remove");
    await this.run(d.main, ["branch", "-D", d.branch], "git branch -D");
    return { removed: true, branch: d.branch };
  }

  private own(cwd: string): void {
    if (!inside(cwd, this.deps.worktreesDir) || resolve(cwd) === resolve(this.deps.worktreesDir)) {
      throw new ChatGitError(403, `${cwd} is not a chat worktree on this host`);
    }
  }

  private async run(cwd: string, args: string[], label: string): Promise<string> {
    const out = await this.deps.git(cwd, args);
    if (out.code !== 0) throw new ChatGitError(409, `${label} failed: ${(out.stderr || out.stdout).trim()}`);
    return out.stdout.trim();
  }
}
