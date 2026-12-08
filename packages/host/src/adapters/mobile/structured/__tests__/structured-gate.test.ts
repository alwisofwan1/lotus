import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { fakeBinDir } from "../../__tests__/support/fake-bin.js";
import { ClaudeConversation } from "../bridges/claude/conversation.js";
import type { ClaudeSessionOptions } from "../bridges/claude/session.js";
import { BridgeRegistry } from "../bridge-registry.js";
import { CellBook } from "../cell-book.js";
import { StructuredSessions } from "../structured-sessions.js";

/** Never spawns; records what each Claude cell was started with. */
function host(path: string) {
  const started: ClaudeSessionOptions[] = [];
  const answerGate = vi.fn((requestId: string) => requestId === "gate-0");
  const store = new StructuredSessions({
    publishNotification: () => undefined,
    fleetChanged: () => undefined,
    book: new CellBook(path),
    registry: new BridgeRegistry({
      env: { PATH: fakeBinDir(mkdtempSync(join(tmpdir(), "lotus-gate-")), ["claude"]) },
      createClaudeSession: (opts) => {
        started.push(opts);
        return {
          conversation: new ClaudeConversation(opts.paneId),
          alive: true,
          thread: "thr-1",
          start: async () => undefined,
          prompt: async () => undefined,
          interrupt: async () => undefined,
          decide: () => false,
          answerGate,
          close: () => undefined,
        };
      },
    }),
  });
  return { store, started, answerGate };
}

describe("LotusBot's gate on a host cell (#395)", () => {
  it("starts a gated Claude cell gated, and keeps it gated across a host restart", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "gate-book-")), "structured-cells.json");
    const first = host(path);
    const gated = await first.store.spawn({ workspaceId: "ws", cwd: "/srv/app", agentType: "claude", gate: true });
    await first.store.spawn({ workspaceId: "ws", cwd: "/srv/app", agentType: "claude" });
    expect(first.started.map((o) => o.gate === true)).toEqual([true, false]);

    const second = host(path);
    await second.store.restore();
    const reopened = second.started.find((o) => o.paneId === gated.paneId);
    expect(reopened?.gate).toBe(true);
  });

  it("hands the desktop's verdict to the cell's session", async () => {
    const { store, answerGate } = host(join(mkdtempSync(join(tmpdir(), "gate-book-")), "structured-cells.json"));
    const cell = await store.spawn({ workspaceId: "ws", cwd: "/srv/app", agentType: "claude", gate: true });
    expect(store.answerGate(cell.paneId, "gate-0", false, "no")).toBe(true);
    expect(answerGate).toHaveBeenCalledWith("gate-0", false, "no");
    expect(store.answerGate(cell.paneId, "gate-5", true)).toBe(false);
    expect(store.answerGate("ss-none", "gate-0", true)).toBe(false);
  });
});
