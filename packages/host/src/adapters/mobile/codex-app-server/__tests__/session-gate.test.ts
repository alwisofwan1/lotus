import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { GatePart } from "../../../../types/interaction.js";
import { CodexAppServerSession } from "../session.js";

// A stand-in `codex app-server`: `hooks/list` trusts the gate when TRUSTED is set. On `turn/start` it
// either plays the trusted hook (asks the cell's gate socket) or, untrusted, asks Codex's own
// approval for the same push. What it heard back is written to OUT.
const FAKE = `
  const { createInterface } = require("node:readline");
  const { connect } = require("node:net");
  const { appendFileSync } = require("node:fs");
  const say = (o) => console.log(JSON.stringify(o));
  const note = (o) => appendFileSync(process.env.OUT, JSON.stringify(o) + "\\n");
  createInterface({ input: process.stdin }).on("line", (line) => {
    const m = JSON.parse(line);
    if (m.method === "initialize") return say({ id: m.id, result: {} });
    if (m.method === "hooks/list") {
      const trustStatus = process.env.TRUSTED ? "trusted" : "untrusted";
      return say({ id: m.id, result: { data: [{ hooks: [{ eventName: "preToolUse", command: '"' + process.env.SCRIPT + '"', trustStatus }] }] } });
    }
    if (m.method === "thread/start") { note({ posture: m.params.approvalPolicy }); return say({ id: m.id, result: { thread: { id: "t" } } }); }
    if (m.method === "turn/start") {
      say({ id: m.id, result: {} });
      say({ method: "turn/started", params: { threadId: "t", turn: { id: "turn-1" } } });
      if (process.env.TRUSTED) {
        const s = connect(process.env.LOTUS_GATE_SOCKET, () => s.write(JSON.stringify({ gate: { title: "Push to a remote", target: "git push" } }) + "\\n"));
        s.on("data", (d) => note({ hook: JSON.parse(String(d)) }));
      } else {
        say({ id: 99, method: "item/commandExecution/requestApproval", params: { turnId: "turn-1", itemId: "i1", command: "/bin/bash -lc 'git push'" } });
      }
      return;
    }
    if (m.id === 99) note({ approval: m.result });
  });
`;

const sessions: CodexAppServerSession[] = [];
afterEach(() => { for (const s of sessions.splice(0)) s.close(); });

async function gated(trusted: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "codex-session-gate-"));
  const out = join(dir, "out.jsonl");
  const scriptPath = join(dir, "host-codex-gate.sh");
  process.env["OUT"] = out;
  process.env["SCRIPT"] = scriptPath;
  if (trusted) process.env["TRUSTED"] = "1";
  else delete process.env["TRUSTED"];
  const session = new CodexAppServerSession({
    paneId: "gate-test", cwd: dir, approvalPolicy: "never", sandbox: "danger-full-access",
    gate: { scriptPath, hooksPath: join(dir, "hooks.json") },
    command: process.execPath, args: ["-e", FAKE],
  });
  sessions.push(session);
  await session.start();
  await session.prompt("push it");
  const heard = async (key: string): Promise<Record<string, unknown>> => {
    for (let i = 0; i < 100; i++) {
      const lines = existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>) : [];
      const hit = lines.find((l) => key in l);
      if (hit !== undefined) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`the fake never heard ${key}`);
  };
  const gate = async (): Promise<GatePart> => {
    for (let i = 0; i < 100; i++) {
      const part = session.conversation.page().turns.flatMap((t) => t.parts).find((p): p is GatePart => p.type === "gate");
      if (part !== undefined) return part;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("no gate part");
  };
  return { session, heard, gate };
}

describe("CodexAppServerSession, LotusBot's gate (#398)", () => {
  it("holds the trusted hook's command for the card, in the chat's own mode", async () => {
    const { session, heard, gate } = await gated(true);
    expect(await heard("posture")).toEqual({ posture: "never" });
    const held = await gate();
    expect(held).toMatchObject({ title: "Push to a remote", target: "git push" });
    expect(session.answerGate(held.requestId, false, "No pushing today")).toBe(true);
    expect(await heard("hook")).toEqual({ hook: { behavior: "deny", message: "No pushing today" } });
    expect((await gate()).outcome).toBe("rejected");
    expect(session.answerGate(held.requestId, true)).toBe(false);
  });

  it("asks through Codex's approvals until the hook is trusted, and the card answers them", async () => {
    const { session, heard, gate } = await gated(false);
    expect(await heard("posture")).toEqual({ posture: "untrusted" });
    const held = await gate();
    expect(held).toMatchObject({ title: "Push to a remote", target: "git push" });
    session.answerGate(held.requestId, true);
    expect(await heard("approval")).toEqual({ approval: { decision: "accept" } });
  });
});
