import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defaultCommandsFor } from "../command-routes.js";
import { CLAUDE_BUILT_INS, claudeCommands, frontMatter, realDisk } from "../slash-commands.js";

describe("claudeCommands", () => {
  let root: string;
  let project: string;
  let config: string;

  function write(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "lotus-slash-"));
    project = join(root, "orbit");
    config = join(root, "claude");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("lists project commands, then the account's, then skills, then built-ins", () => {
    write(join(project, ".claude/commands/release.md"), "---\ndescription: Cut a release build\nargument-hint: [version]\n---\nDo it.");
    write(join(config, "commands/standup.md"), "# Write today's standup\n\nBody.");
    write(join(config, "skills/tdd/SKILL.md"), "---\nname: tdd\ndescription: \"Red, green, refactor\"\n---\n");

    const names = claudeCommands(project, config).map((c) => `${c.source}:${c.name}`);

    expect(names.slice(0, 3)).toEqual(["project:release", "user:standup", "skill:tdd"]);
    expect(names.slice(3)).toEqual(CLAUDE_BUILT_INS.map((c) => `built-in:${c.name}`));
  });

  it("reads description and hint from front matter, else the first line", () => {
    write(join(project, ".claude/commands/release.md"), "---\ndescription: Cut a release build\nargument-hint: [version]\n---\n");
    write(join(config, "commands/standup.md"), "\n# Write today's standup\n");

    const [release, standup] = claudeCommands(project, config);

    expect(release).toEqual({ name: "release", description: "Cut a release build", hint: "[version]", source: "project" });
    expect(standup).toEqual({ name: "standup", description: "Write today's standup", source: "user" });
  });

  it("names a command in a sub-folder with a folder: prefix", () => {
    write(join(project, ".claude/commands/frontend/lint.md"), "Lint the web app");

    expect(claudeCommands(project, config)[0]?.name).toBe("frontend:lint");
  });

  it("lets the project win over the account and the account over a built-in", () => {
    write(join(project, ".claude/commands/review.md"), "Project review");
    write(join(config, "commands/review.md"), "My review");

    const reviews = claudeCommands(project, config).filter((c) => c.name === "review");

    expect(reviews).toEqual([{ name: "review", description: "Project review", source: "project" }]);
  });

  it("leaves out a skill only the model may call", () => {
    write(join(config, "skills/hidden/SKILL.md"), "---\nname: hidden\nuser-invocable: false\n---\n");

    expect(claudeCommands(undefined, config).some((c) => c.name === "hidden")).toBe(false);
  });

  it("is only the built-ins when nothing is on disk", () => {
    expect(claudeCommands(join(root, "missing"), join(root, "none"))).toEqual(CLAUDE_BUILT_INS);
  });

  it("clips a long description to one short line", () => {
    write(join(config, "commands/long.md"), `---\ndescription: ${"word ".repeat(80)}\n---\n`);

    const long = claudeCommands(undefined, config)[0]!;

    expect(long.description.length).toBeLessThanOrEqual(140);
    expect(long.description.endsWith("…")).toBe(true);
  });
});

describe("frontMatter", () => {
  it("reads flat keys and strips quotes", () => {
    expect(frontMatter("---\nname: 'tdd'\nDescription: x\n---\nbody").fields).toEqual({ name: "tdd", description: "x" });
  });

  it("is the whole text as body when there is none", () => {
    expect(frontMatter("just text")).toEqual({ fields: {}, body: "just text" });
  });
});

describe("realDisk", () => {
  it("answers empty for a folder or file that is not there", () => {
    expect(realDisk.entries("/no/such/dir")).toEqual([]);
    expect(realDisk.text("/no/such/file.md")).toBeUndefined();
  });
});

describe("defaultCommandsFor", () => {
  it("knows no commands for a runner it has no reader for", () => {
    expect(defaultCommandsFor({ paneId: "p", agentType: "gemini" } as never)).toBeUndefined();
  });
});
