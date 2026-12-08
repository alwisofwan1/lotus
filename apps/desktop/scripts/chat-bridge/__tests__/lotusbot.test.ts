import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DELEGATION_NOTE, claudeSystemNote, claudeToolOptions } from "../claude-session";
import { CONCISE_REPLIES_NOTE, SUB_AGENT_NOTE } from "../delegation-note";
import { LOTUSBOT_NOTE, SOUL_HEADING, lotusBotToolRefusal, turnInstructions } from "../lotusbot";
import { threadStartParams } from "../protocol";

const folder = "/state/lotusbot";
const claudeJson = { mcpServers: { lotus: { command: "bun", args: ["/app/lotus-mcp-server.mjs"] }, github: { command: "gh-mcp" } } };
const env = { LOTUS_PROFILE_KEY: "lotus", LOTUS_CHAT_THREAD_ID: "bot" };

describe("LotusBot's system note", () => {
  it("puts the core LotusBot rules above the delegation note", () => {
    const note = claudeSystemNote({ lotusbot: "bot" });
    expect(note.startsWith(LOTUSBOT_NOTE)).toBe(true);
    expect(note).toContain(DELEGATION_NOTE);
    expect(LOTUSBOT_NOTE).toContain("cwd");
    expect(LOTUSBOT_NOTE).toMatch(/rebuild/i);
    expect(LOTUSBOT_NOTE).toMatch(/no terminal/i);
  });

  it("keeps the reply style after the rules when Concise replies is on", () => {
    expect(claudeSystemNote({ lotusbot: "bot", conciseReplies: true }).endsWith(CONCISE_REPLIES_NOTE)).toBe(true);
  });

  it("leaves an ordinary chat's and a delegated chat's note unchanged", () => {
    expect(claudeSystemNote({})).toBe(DELEGATION_NOTE);
    expect(claudeSystemNote({ subAgent: "worker" })).toBe(SUB_AGENT_NOTE);
    // A thread LotusBot started does the task itself, like any delegated chat, and never hears the rules.
    expect(claudeSystemNote({ subAgent: "worker", lotusbot: "descendant" })).toBe(SUB_AGENT_NOTE);
  });

  it("accepts only the two LotusBot kinds the host sends", () => {
    expect(threadStartParams.parse({ threadId: "t", cwd: "/r", lotusbot: "bot" }).lotusbot).toBe("bot");
    expect(threadStartParams.parse({ threadId: "t", cwd: "/r" }).lotusbot).toBeUndefined();
    expect(() => threadStartParams.parse({ threadId: "t", cwd: "/r", lotusbot: "lead" })).toThrow();
  });
});

describe("LotusBot's tools", () => {
  it("has no Bash, keeps the other-profile hide, and loads only this app's Lotus MCP", () => {
    const options = claudeToolOptions({ lotusbot: "bot", cwd: folder, env, readClaudeJson: () => claudeJson });
    expect(options.disallowedTools).toEqual(expect.arrayContaining(["Bash", "mcp__lotus-dev__*"]));
    expect(options.strictMcpConfig).toBe(true);
    expect(Object.keys(options.mcpServers ?? {})).toEqual(["lotus"]);
    expect(options.hooks?.PreToolUse?.length).toBe(1);
  });

  it("changes nothing for an ordinary chat or one LotusBot started", () => {
    for (const lotusbot of [undefined, "descendant"] as const) {
      const options = claudeToolOptions({ lotusbot, cwd: "/repo", env, readClaudeJson: () => claudeJson });
      expect(options).toEqual({ disallowedTools: ["mcp__lotus-dev__*"] });
    }
  });

  it("refuses a write outside its folder and Bash, through the hook that runs before allow rules", async () => {
    const options = claudeToolOptions({ lotusbot: "bot", cwd: folder, env, readClaudeJson: () => claudeJson });
    const hook = options.hooks!.PreToolUse![0].hooks[0];
    const run = (tool_name: string, tool_input: unknown) =>
      hook({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: "u", session_id: "s", transcript_path: "", cwd: folder } as never, "u", {
        signal: new AbortController().signal,
      });
    const outside = await run("Write", { file_path: "/repo/src/app.ts", content: "x" });
    expect(outside).toMatchObject({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" } });
    const inside = await run("Edit", { file_path: `${folder}/memory/index.md`, old_string: "a", new_string: "b" });
    expect(inside).toEqual({});
  });
});

describe("lotusBotToolRefusal", () => {
  it("allows a write inside the folder, relative or absolute", () => {
    expect(lotusBotToolRefusal("Write", { file_path: `${folder}/notes.md` }, folder)).toBeNull();
    expect(lotusBotToolRefusal("Write", { file_path: "notes.md" }, folder)).toBeNull();
    expect(lotusBotToolRefusal("NotebookEdit", { notebook_path: `${folder}/a.ipynb` }, folder)).toBeNull();
  });

  it("refuses a write that leaves the folder, also by .. or a sibling with the same prefix", () => {
    expect(lotusBotToolRefusal("Write", { file_path: "/repo/a.ts" }, folder)).toMatch(/only inside/);
    expect(lotusBotToolRefusal("Edit", { file_path: `${folder}/../secrets.txt` }, folder)).toMatch(/only inside/);
    expect(lotusBotToolRefusal("MultiEdit", { file_path: `${folder}-old/a.md` }, folder)).toMatch(/only inside/);
    expect(lotusBotToolRefusal("Write", {}, folder)).toMatch(/only inside/);
  });

  it("follows a symlink inside the folder to where it really points", () => {
    const root = mkdtempSync(join(tmpdir(), "lotusbot-link-"));
    const own = join(root, "lotusbot");
    const outside = join(root, "repo");
    mkdirSync(own);
    mkdirSync(outside);
    symlinkSync(outside, join(own, "escape"));
    expect(lotusBotToolRefusal("Write", { file_path: join(own, "escape", "a.ts") }, own)).toMatch(/only inside/);
    expect(lotusBotToolRefusal("Write", { file_path: join(own, "memory", "new", "a.md") }, own)).toBeNull();
  });

  it("refuses Bash and lets reading tools through", () => {
    expect(lotusBotToolRefusal("Bash", { command: "ls" }, folder)).toMatch(/no terminal/);
    expect(lotusBotToolRefusal("Read", { file_path: "/repo/a.ts" }, folder)).toBeNull();
    expect(lotusBotToolRefusal("mcp__lotus__lotus_list_tasks", {}, folder)).toBeNull();
  });
});

describe("turnInstructions (#383)", () => {
  it("puts the Soul under its own heading, below the name note, and adds nothing when both are empty", () => {
    expect(turnInstructions(null, null)).toBeNull();
    expect(turnInstructions("Your name is now Jarvis; you were LotusBot.", null)).toBe(
      "<lotus-instructions>\nYour name is now Jarvis; you were LotusBot.\n</lotus-instructions>\n\n",
    );
    const both = turnInstructions("Your name is now Jarvis.", "Speak casually.")!;
    expect(both).toContain("Your name is now Jarvis.\n\n" + SOUL_HEADING + "\nSpeak casually.\n</lotus-instructions>");
    expect(SOUL_HEADING).toMatch(/never change/);
  });
});
