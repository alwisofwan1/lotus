import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodexAppServerSession } from "../session.js";

/** A stand-in `codex app-server`: a turn holds until steered; STEER_FAILS refuses the steer. Requests go to OUT. */
const FAKE = `
  const { createInterface } = require("node:readline");
  const { appendFileSync } = require("node:fs");
  const say = (o) => console.log(JSON.stringify(o));
  let turns = 0;
  const user = (turnId, id, text) => say({ method: "item/completed", params: { threadId: "t", turnId, item: { type: "userMessage", id, content: [{ type: "text", text }] } } });
  createInterface({ input: process.stdin }).on("line", (line) => {
    const m = JSON.parse(line);
    if (m.method) appendFileSync(process.env.OUT, JSON.stringify({ method: m.method, expectedTurnId: m.params?.expectedTurnId }) + "\\n");
    if (m.method === "initialize") return say({ id: m.id, result: {} });
    if (m.method === "thread/start") return say({ id: m.id, result: { thread: { id: "t" } } });
    if (m.method === "turn/start") {
      const id = "turn-" + ++turns;
      say({ id: m.id, result: { turn: { id } } });
      say({ method: "turn/started", params: { threadId: "t", turn: { id } } });
      return user(id, "u" + turns, m.params.input[0].text);
    }
    if (m.method === "turn/steer") {
      if (process.env.STEER_FAILS) return say({ id: m.id, error: { code: -32600, message: "no active turn" } });
      say({ id: m.id, result: {} });
      user(m.params.expectedTurnId, "s1", m.params.input[0].text);
      say({ method: "item/completed", params: { threadId: "t", turnId: m.params.expectedTurnId, item: { type: "agentMessage", id: "a1", text: "STEERED" } } });
      return say({ method: "turn/completed", params: { threadId: "t", turn: { id: m.params.expectedTurnId, status: "completed" } } });
    }
  });
`;

const open: CodexAppServerSession[] = [];
afterEach(() => { for (const s of open.splice(0)) s.close(); });

function session(env: Record<string, string> = {}): { s: CodexAppServerSession; requests: () => Array<{ method: string; expectedTurnId?: string }> } {
  const out = join(mkdtempSync(join(tmpdir(), "codex-steer-")), "out.jsonl");
  Object.assign(process.env, { OUT: out, STEER_FAILS: "" }, env);
  const s = new CodexAppServerSession({ paneId: "steer", cwd: tmpdir(), approvalPolicy: "never", sandbox: "read-only", command: process.execPath, args: ["-e", FAKE] });
  open.push(s);
  const requests = () => readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { method: string; expectedTurnId?: string });
  return { s, requests };
}

const methods = (r: Array<{ method: string }>) => r.map((x) => x.method).filter((m) => m.startsWith("turn/"));

describe("CodexAppServerSession.send (#416)", () => {
  it("steers the running turn, which then holds both messages", async () => {
    const { s, requests } = session();
    await s.start();
    await s.prompt("run five steps");
    await s.send("stop now");
    await new Promise((r) => setTimeout(r, 50));
    expect(requests().find((r) => r.method === "turn/steer")?.expectedTurnId).toBe("turn-1");
    const turns = s.conversation.page().turns;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.parts.filter((p) => p.type === "user_message").map((p) => p.type === "user_message" && p.text)).toEqual(["run five steps", "stop now"]);
  });

  it("starts a turn when none runs", async () => {
    const { s, requests } = session();
    await s.start();
    await s.send("hello");
    expect(methods(requests())).toEqual(["turn/start"]);
  });

  it("starts a new turn when the one it steered had already ended", async () => {
    const { s, requests } = session({ STEER_FAILS: "1" });
    await s.start();
    await s.prompt("one");
    await s.send("two");
    expect(methods(requests())).toEqual(["turn/start", "turn/steer", "turn/start"]);
  });
});
