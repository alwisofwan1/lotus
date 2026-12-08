import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { realGit } from "../../core/git.js";
import { ChatGit, ChatGitError, slug } from "../chat-git.js";
import { chatGitHandler } from "../routes/chat-git.js";

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "chat-git-")));
  const repo = join(root, "projects", "app");
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "dev@example.com");
  git(repo, "config", "user.name", "Dev");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  const chatGit = new ChatGit({ git: realGit, worktreesDir: join(root, "state", "chat-worktrees"), projectPaths: () => [repo] });
  const commit = (cwd: string, file: string, body: string) => {
    writeFileSync(join(cwd, file), body);
    git(cwd, "add", ".");
    git(cwd, "-c", "user.email=dev@example.com", "-c", "user.name=Dev", "commit", "-q", "-m", `edit ${file}`);
  };
  return { root, repo, chatGit, git, commit };
}

describe("ChatGit", () => {
  it("makes a worktree on its own branch from a project's HEAD, and refuses any other folder", async () => {
    const { root, repo, chatGit, git } = setup();
    const made = await chatGit.worktree(repo, "Fix the Login page!");
    expect(made.branch).toMatch(/^lotus\/d-fix-the-login-page-[0-9a-f]{6}$/);
    expect(made.path.startsWith(join(root, "state", "chat-worktrees"))).toBe(true);
    expect(made.base).toBe(git(repo, "rev-parse", "HEAD"));
    expect(git(made.path, "branch", "--show-current")).toBe(made.branch);
    await expect(chatGit.worktree(join(root, "elsewhere"), "x")).rejects.toMatchObject({ status: 403 });
    expect(slug("***")).toBe("task");
  });

  it("counts the child's commits and reports its branch against the main worktree's", async () => {
    const { repo, chatGit, commit } = setup();
    const { path, branch, base } = await chatGit.worktree(repo, "work");
    expect(await chatGit.commitsSince(path, base)).toBe(0);
    commit(path, "b.txt", "two\n");
    writeFileSync(join(path, "scratch.txt"), "x");
    expect(await chatGit.commitsSince(path, base)).toBe(1);
    expect(await chatGit.delegated(path)).toMatchObject({ branch, into: "main", main: repo, uncommitted: 1 });
    expect((await chatGit.delegated(path)).commits).toEqual([expect.stringMatching(/ edit b\.txt$/)]);
  });

  it("merges committed work with --no-ff, refuses uncommitted or empty work, and aborts a conflict", async () => {
    const { repo, chatGit, commit, git } = setup();
    const empty = await chatGit.worktree(repo, "empty");
    await expect(chatGit.merge(empty.path)).rejects.toThrow(/nothing to merge/);

    const ok = await chatGit.worktree(repo, "ok");
    commit(ok.path, "b.txt", "two\n");
    writeFileSync(join(ok.path, "loose.txt"), "x");
    await expect(chatGit.merge(ok.path)).rejects.toThrow(/uncommitted/);
    git(ok.path, "clean", "-fq");
    const merged = await chatGit.merge(ok.path);
    expect(merged).toMatchObject({ into: "main", branch: ok.branch });
    expect(git(repo, "log", "-1", "--format=%s")).toBe(`Merge ${ok.branch} into main`);

    const clash = await chatGit.worktree(repo, "clash");
    commit(clash.path, "a.txt", "theirs\n");
    commit(repo, "a.txt", "ours\n");
    await expect(chatGit.merge(clash.path)).rejects.toThrow(/conflicts with main in: a\.txt/);
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("discards the worktree and its branch, and touches nothing outside chat worktrees", async () => {
    const { repo, chatGit, commit, git } = setup();
    const { path, branch } = await chatGit.worktree(repo, "drop");
    commit(path, "b.txt", "two\n");
    expect(await chatGit.discard(path)).toEqual({ branch });
    expect(existsSync(path)).toBe(false);
    expect(git(repo, "branch", "--list", branch)).toBe("");
    await expect(chatGit.discard(repo)).rejects.toBeInstanceOf(ChatGitError);
    await expect(chatGit.merge(repo)).rejects.toMatchObject({ status: 403 });
  });
});

describe("ChatGit.reap", () => {
  it("removes a worktree whose work is all in the main branch, and keeps one that would lose work", async () => {
    const { repo, chatGit, commit, git } = setup();
    const merged = await chatGit.worktree(repo, "merged");
    commit(merged.path, "b.txt", "two\n");
    await chatGit.merge(merged.path);
    expect(await chatGit.reap(merged.path)).toEqual({ removed: true, branch: merged.branch });
    expect(existsSync(merged.path)).toBe(false);
    expect(git(repo, "branch", "--list", merged.branch)).toBe("");

    const open = await chatGit.worktree(repo, "open");
    commit(open.path, "c.txt", "three\n");
    expect(await chatGit.reap(open.path)).toEqual({ removed: false, kept: "1 commits not in main" });
    writeFileSync(join(open.path, "loose.txt"), "x");
    expect(await chatGit.reap(open.path)).toEqual({ removed: false, kept: "1 uncommitted files" });
    expect(existsSync(open.path)).toBe(true);
    await expect(chatGit.reap(repo)).rejects.toMatchObject({ status: 403 });
  });
});

describe("POST /v1/chat-git/:op", () => {
  async function post(chatGit: ChatGit, op: string, body: unknown) {
    const handler = chatGitHandler(chatGit);
    const server = createServer((req, res) => void handler(req, res, { op }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    } finally {
      server.close();
    }
  }

  it("answers each op, and says why it refused", async () => {
    const { repo, chatGit } = setup();
    const made = await post(chatGit, "worktree", { repo, title: "route" });
    expect(made.status).toBe(200);
    expect(await post(chatGit, "commits", { cwd: made.body["path"], base: made.body["base"] })).toEqual({ status: 200, body: { count: 0 } });
    expect((await post(chatGit, "delegated", { cwd: made.body["path"] })).body).toMatchObject({ into: "main" });
    expect(await post(chatGit, "merge", {})).toEqual({ status: 400, body: { ok: false, error: "cwd is required" } });
    expect((await post(chatGit, "discard", { cwd: repo })).status).toBe(403);
    expect(await post(chatGit, "reap", { cwd: made.body["path"] })).toMatchObject({ status: 200, body: { removed: true } });
    expect((await post(chatGit, "rebase", {})).status).toBe(404);
  });
});
