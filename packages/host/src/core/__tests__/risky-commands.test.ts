import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { currentBranch, riskyCommand } from "../risky-commands.js";

describe("riskyCommand", () => {
  const cases: Array<[string, string[]]> = [
    ["Merge a pull request", ["gh pr merge 412 --squash", "gh  pr   merge", "env GH_TOKEN=x gh pr merge 1", "cd acme-web && gh pr merge 412", "/opt/homebrew/bin/gh pr merge 3"]],
    ["Push to a remote", ["git push", "git push --force origin main", "git  push", "git -C acme-web push", "bun run test && git push origin HEAD", "env GIT_TRACE=1 git push"]],
    ["Delete files recursively", ["rm -rf build", "rm -r dist", "rm -fr node_modules", "rm -f -r out", "rm --recursive tmp", "cd x; rm -R y"]],
    ["Delete a branch", ["git branch -D old", "git branch --delete --force old", "git  branch  -D  a b"]],
    ["Throw away uncommitted work", ["git reset --hard", "git reset --hard HEAD~1", "git stash && git reset --hard origin/main"]],
    ["Comment on or review a pull request", ["gh pr comment 412 --body hi", "gh pr review 412 --approve", "env X=1 gh  pr  review 3"]],
    ["Send to Slack or Notion", ["curl -X POST https://hooks.slack.com/services/T/B/C -d @msg.json", "curl https://api.notion.com/v1/pages", "http POST slack.com/api/chat.postMessage", "wget https://www.notion.so/x"]],
    ["Call Lotus directly", ["cat ~/.lotus/lotus-mcp-ipc.json", "jq -r .secret ~/.lotus-dev/lotus-mcp-ipc.json"]],
  ];
  for (const [title, commands] of cases) {
    it(`catches: ${title}`, () => {
      for (const command of commands) expect(riskyCommand(command), command).toBe(title);
    });
  }

  it("catches a merge only into a protected branch", () => {
    expect(riskyCommand("git merge feature", { branch: "main" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git merge feature", { branch: "release/2.1" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git checkout main && git merge feature", { branch: "feature" })).toBe("Merge into a protected branch");
    expect(riskyCommand("git merge main", { branch: "lotus/fix-tests" })).toBeNull();
    expect(riskyCommand("git merge --abort", { branch: "main" })).toBeNull();
    expect(riskyCommand("git merge-base main HEAD", { branch: "main" })).toBeNull();
  });

  it("asks about a risky command inside quotes too: an extra card beats letting `bash -c '…'` through", () => {
    expect(riskyCommand("bash -c 'rm -rf build'")).toBe("Delete files recursively");
    expect(riskyCommand("git commit -m 'note: rm -rf is risky'")).toBe("Delete files recursively");
  });

  it("lets ordinary commands through: status, tests, builds, reads", () => {
    for (const command of [
      "git status",
      "git diff --stat",
      "git log --oneline -5",
      "bun run test",
      "cargo build",
      "npm run build",
      "gh pr view 412",
      "gh pr list",
      "rm file.txt",
      "rm -f stale.log",
      "git branch -d merged",
      "git reset HEAD file.ts",
      "curl https://example.com",
      "my-gh pr merge",
      "echo ghpr merge",
      "git pushd",
    ]) {
      expect(riskyCommand(command), command).toBeNull();
    }
  });
});

describe("currentBranch", () => {
  it("names the checked-out branch, and null outside a repo", () => {
    const repo = mkdtempSync(join(tmpdir(), "risky-branch-"));
    execFileSync("git", ["init", "-q", "-b", "release/2.1"], { cwd: repo });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: repo });
    expect(currentBranch(repo)).toBe("release/2.1");
    expect(currentBranch(mkdtempSync(join(tmpdir(), "risky-none-")))).toBeNull();
  });
});
