import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ClaudeStreamSession } from "../session.js";

const FAKE = join(__dirname, "fake-claude.mjs");

const open: ClaudeStreamSession[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
});

function session(script: string): ClaudeStreamSession {
  process.env["FAKE_CLAUDE"] = script;
  const s = new ClaudeStreamSession({ paneId: "ss-steer", cwd: process.cwd(), command: process.execPath, args: [FAKE], approvals: false });
  open.push(s);
  return s;
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
}

const shape = (s: ClaudeStreamSession) =>
  s.conversation.page().turns.map((t) => t.parts.filter((p) => p.type !== "result").map((p) => (p.type === "user_message" ? `you: ${p.text}` : p.type)));

describe("ClaudeStreamSession.send (#416)", () => {
  it("joins a running turn where Claude took it in, and the turn ends once", async () => {
    const s = session("steer");
    void s.prompt("run five steps");
    await until(() => s.conversation.page().turns[0]?.parts.some((p) => p.type === "tool_call") ?? false);
    await s.send("stop now");
    await until(() => s.conversation.page().turns[0]?.endedAt !== undefined);
    expect(shape(s)).toEqual([["you: run five steps", "tool_call", "you: stop now", "assistant_text"]]);
  });

  it("opens the next turn when Claude takes it in only after the running one ended", async () => {
    const s = session("ok");
    void s.prompt("tell a story");
    await s.send("say BANANA");
    await until(() => s.conversation.page().turns.length === 2 && s.conversation.page().turns.every((t) => t.endedAt !== undefined));
    expect(shape(s)).toEqual([
      ["you: tell a story", "assistant_text"],
      ["you: say BANANA", "assistant_text"],
    ]);
  });

  it("starts a turn when none runs", async () => {
    const s = session("ok");
    await s.send("hello");
    await until(() => s.conversation.page().turns[0]?.endedAt !== undefined);
    expect(shape(s)).toEqual([["you: hello", "assistant_text"]]);
  });
});
