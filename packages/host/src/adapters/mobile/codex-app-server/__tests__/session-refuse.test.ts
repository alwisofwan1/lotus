import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { CodexAppServerSession } from "../session.js";

describe("CodexAppServerSession.prompt", () => {
  it("turns a rejected turn/start into an error turn instead of dropping it", async () => {
    const session = new CodexAppServerSession({
      paneId: "refuse-test", cwd: tmpdir(), approvalPolicy: "never", sandbox: "read-only",
      command: process.execPath,
      args: ["-e", `
        const { createInterface } = require("node:readline");
        const say = (o) => console.log(JSON.stringify(o));
        createInterface({ input: process.stdin }).on("line", (line) => {
          const request = JSON.parse(line);
          if (request.method === "initialize") say({ id: request.id, result: {} });
          else if (request.method === "thread/start") say({ id: request.id, result: { thread: { id: "t" } } });
          else if (request.method === "turn/start") say({ id: request.id, error: { code: -32600, message: "thread not loaded" } });
        });
      `],
    });
    try {
      await session.start();
      await expect(session.prompt("hello")).resolves.toBeUndefined();
      const [turn] = session.conversation.page().turns;
      expect(turn?.stopReason).toBe("error");
      expect(turn?.parts.find((p) => p.type === "error")).toMatchObject({ message: expect.stringContaining("thread not loaded") });
    } finally {
      session.close();
    }
  });
});
