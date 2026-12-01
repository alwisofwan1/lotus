import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Git } from "../../../core/git.js";
import { claudeAgents, FileIndex, folderEntries, listChanged, listFiles, searchFiles } from "../file-mentions.js";

const FILES = [
  "lib/app/router.dart",
  "lib/core/auth_service.dart",
  "lib/core/host_api.dart",
  "lib/core/storage/prefs.dart",
  "test/app/router_test.dart",
  "test/core/auth_service_test.dart",
  "README.md",
];

function fakeGit(answers: Record<string, { code: number; stdout: string }>): Git & { calls: string[][] } {
  const calls: string[][] = [];
  const git = (async (_cwd: string, args: string[]) => {
    calls.push(args);
    const hit = answers[args[0] ?? ""] ?? { code: 128, stdout: "" };
    return { ...hit, stderr: "" };
  }) as Git & { calls: string[][] };
  git.calls = calls;
  return git;
}

describe("searchFiles", () => {
  it("ranks a name that contains the query, then a loose name, then the folder path", () => {
    const paths = searchFiles(FILES, "rtst").map((h) => h.path);
    expect(paths[0]).toBe("test/app/router_test.dart");

    const ranked = searchFiles(FILES, "core").map((h) => h.path);
    expect(ranked).toEqual(["lib/core/auth_service.dart", "lib/core/host_api.dart", "lib/core/storage/prefs.dart", "test/core/auth_service_test.dart"]);

    expect(searchFiles(FILES, "auth").map((h) => h.path)).toEqual(["lib/core/auth_service.dart", "test/core/auth_service_test.dart"]);
  });

  it("ignores case and keeps to the limit", () => {
    expect(searchFiles(FILES, "README").map((h) => h.path)).toEqual(["README.md"]);
    expect(searchFiles(FILES, "a", 2)).toHaveLength(2);
  });

  it("searches inside a folder when the query has a slash", () => {
    expect(searchFiles(FILES, "core/ho").map((h) => h.path)).toEqual(["lib/core/host_api.dart"]);
  });
});

describe("folderEntries", () => {
  it("lists one level: folders first with a trailing slash, then files", () => {
    expect(folderEntries(FILES, "")).toEqual([
      { path: "lib/", dir: true },
      { path: "test/", dir: true },
      { path: "README.md", dir: false },
    ]);
    expect(folderEntries(FILES, "lib/core/").map((e) => e.path)).toEqual([
      "lib/core/storage/",
      "lib/core/auth_service.dart",
      "lib/core/host_api.dart",
    ]);
  });
});

describe("listFiles", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "lotus-files-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(rel: string): void {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), "x");
  }

  it("asks git for tracked and untracked files, skipping ignored ones", async () => {
    const git = fakeGit({ "ls-files": { code: 0, stdout: "b.ts\0a/c.ts\0" } });
    expect(await listFiles(git, root)).toEqual(["a/c.ts", "b.ts"]);
    expect(git.calls[0]).toEqual(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  });

  it("walks the folder when it is not a repo, skipping heavy folders", async () => {
    write("src/main.ts");
    write("node_modules/pkg/index.js");
    write(".git/HEAD");
    write("README.md");
    const git = fakeGit({});
    expect(await listFiles(git, root)).toEqual(["README.md", "src/main.ts"]);
  });
});

describe("listChanged", () => {
  it("names each changed file with a one-letter mark", async () => {
    const git = fakeGit({ status: { code: 0, stdout: " M lib/a.dart\0?? lib/b.dart\0" } });
    expect(await listChanged(git, "/x")).toEqual([
      { path: "lib/a.dart", mark: "M" },
      { path: "lib/b.dart", mark: "+" },
    ]);
  });

  it("is empty outside a repo", async () => {
    expect(await listChanged(fakeGit({}), "/x")).toEqual([]);
  });
});

describe("FileIndex", () => {
  it("reads a folder once while the list is fresh, and again after", async () => {
    let now = 0;
    const git = fakeGit({ "ls-files": { code: 0, stdout: "a.ts\0" } });
    const index = new FileIndex(git, 1000, () => now);
    await index.files("/x");
    await index.files("/x");
    expect(git.calls).toHaveLength(1);
    now = 2000;
    await index.files("/x");
    expect(git.calls).toHaveLength(2);
  });
});

describe("claudeAgents", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "lotus-agents-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("reads project agents before the account's, the project winning a name", () => {
    const write = (rel: string, text: string) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    };
    write("orbit/.claude/agents/reviewer.md", "---\nname: reviewer\ndescription: Reviews diffs\n---\nBody");
    write("config/agents/reviewer.md", "---\nname: reviewer\ndescription: Mine\n---\n");
    write("config/agents/planner.md", "---\ndescription: Plans work\n---\n");

    expect(claudeAgents(join(root, "orbit"), join(root, "config"))).toEqual([
      { name: "reviewer", description: "Reviews diffs" },
      { name: "planner", description: "Plans work" },
    ]);
  });
});
