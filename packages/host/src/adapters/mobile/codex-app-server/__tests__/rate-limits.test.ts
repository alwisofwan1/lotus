import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { CodexAppServerSession } from "../session.js";
import { codexRateLimit } from "../rate-limits.js";

describe("Codex rate limits", () => {
  it("exposes quota received over the app-server notification stream", async () => {
    const session = new CodexAppServerSession({
      paneId: "quota-test", cwd: tmpdir(), approvalPolicy: "never", sandbox: "read-only",
      command: process.execPath,
      args: ["-e", `
        const { createInterface } = require("node:readline");
        createInterface({ input: process.stdin }).on("line", (line) => {
          const request = JSON.parse(line);
          if (request.method === "initialize") {
            console.log(JSON.stringify({ id: request.id, result: {} }));
          } else if (request.method === "thread/start") {
            console.log(JSON.stringify({ id: request.id, result: { thread: { id: "test-thread" } } }));
            console.log(JSON.stringify({ method: "account/rateLimits/updated", params: {
              rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1795950000 } }
            } }));
          }
        });
      `],
    });
    try {
      await session.start();
      await vi.waitFor(() => expect(session.usage()).toEqual({
        status: "rejected", window: "five_hour", windowMinutes: 300, resetsAt: 1795950000,
      }));
    } finally {
      session.close();
    }
  });

  it("projects the window that resets last when two limits are exhausted", () => {
    expect(codexRateLimit({ rateLimits: {
      limitId: "codex",
      primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 100 },
      secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 200 },
    } })).toEqual({ status: "rejected", window: "weekly", windowMinutes: 10080, resetsAt: 200 });
  });

  it("avoids false exhaustion when credits are available or the bucket is unrelated", () => {
    const primary = { usedPercent: 100, windowDurationMins: 300, resetsAt: 100 };
    expect(codexRateLimit({ rateLimits: { primary, credits: { hasCredits: true } } })?.status).toBe("allowed");
    expect(codexRateLimit({ rateLimits: { primary, limitId: "codex_other" } })).toBeUndefined();
  });

  it("reports an explicit account restriction without inventing a reset time", () => {
    expect(codexRateLimit({ rateLimits: {
      rateLimitReachedType: "workspace_member_usage_limit_reached",
      primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 100 },
    } })).toEqual({ status: "rejected", window: "usage" });
  });
});
