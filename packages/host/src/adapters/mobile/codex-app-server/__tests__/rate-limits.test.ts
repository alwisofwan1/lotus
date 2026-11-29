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

  it("reads the reset itself when a turn fails on the limit, as codex 0.172 sends no codex bucket then", async () => {
    // Recorded 2026-11-29: the failing turn brings only an empty `premium` bucket and an `error`
    // with codexErrorInfo usageLimitExceeded; the reset is only in `account/rateLimits/read`.
    const session = new CodexAppServerSession({
      paneId: "limit-test", cwd: tmpdir(), approvalPolicy: "never", sandbox: "read-only",
      command: process.execPath,
      args: ["-e", `
        const { createInterface } = require("node:readline");
        const say = (o) => console.log(JSON.stringify(o));
        createInterface({ input: process.stdin }).on("line", (line) => {
          const request = JSON.parse(line);
          if (request.method === "initialize") say({ id: request.id, result: {} });
          else if (request.method === "thread/start") say({ id: request.id, result: { thread: { id: "t" } } });
          else if (request.method === "turn/start") {
            say({ id: request.id, result: { turn: { id: "u" } } });
            say({ method: "account/rateLimits/updated", params: { rateLimits: { limitId: "premium", primary: null, secondary: null } } });
            say({ method: "error", params: { error: { message: "You hit your usage limit", codexErrorInfo: "usageLimitExceeded" },
              willRetry: false, threadId: "t", turnId: "u" } });
          } else if (request.method === "account/rateLimits/read") {
            say({ id: request.id, result: { rateLimits: { limitId: "codex", rateLimitReachedType: "rate_limit_reached",
              primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1795956837 },
              secondary: { usedPercent: 37, windowDurationMins: 10080, resetsAt: 1796275319 },
              credits: { hasCredits: false, unlimited: false } } } });
          }
        });
      `],
    });
    try {
      await session.start();
      await session.prompt("say hi");
      await vi.waitFor(() => expect(session.usage()).toEqual({
        status: "rejected", window: "five_hour", windowMinutes: 300, resetsAt: 1795956837,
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
