import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type React from "react";

const { stopped } = vi.hoisted(() => ({ stopped: { emit: (_paneId: string, _conversationId?: string | null) => {} } }));
vi.mock("../../services/agent-stopped-event", () => ({
  subscribeAgentStopped: (onStopped: typeof stopped.emit) => { stopped.emit = onStopped; return () => {}; },
}));
vi.mock("@/hooks/usePtySession", () => ({
  usePtySession: () => ({ sessionId: "s", status: "connected", mode: "command", reattached: false, write: vi.fn(), writeConfirmed: vi.fn(async () => {}), resize: vi.fn() }),
}));
vi.mock("@dnd-kit/core", () => ({ useDroppable: () => ({ setNodeRef: vi.fn(), isOver: false }) }));
vi.mock("@/lib/tauri-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri-api")>()),
  listClaudeSessions: vi.fn(async () => []),
  listAccounts: vi.fn(async () => []),
  getUsageSnapshot: vi.fn(async () => []),
}));
vi.mock("@/lib/runner-registry-cache", () => ({
  runnerRegistryCache: { getRunner: vi.fn(async () => null), listRunners: vi.fn(async () => ({ runners: [] })) },
}));
vi.mock("../nodes/CanvasNodeFrame", () => ({ CanvasNodeFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../nodes/CanvasPtyViewport", () => ({ CanvasPtyViewport: () => <div /> }));
vi.mock("../../hooks/useCanvasLodTier", () => ({ useCanvasLodTier: () => "full" }));
vi.mock("../../hooks/useCanvasBehaviorSettings", () => ({ useCanvasBehaviorSettings: () => ({ allowAgentCanvasControl: false }) }));
vi.mock("../../services/canvas-drop-target-store", () => ({ useCanvasDropTarget: () => false }));
vi.mock("../../hooks/useAgentReplyRegistration", () => ({ useAgentReplyRegistration: vi.fn() }));

import { LiveAgentNode } from "../nodes/LiveAgentNode";

const onPersistSession = vi.fn(async () => true);

async function mountNode(runner: string) {
  const props = {
    id: "agent-1",
    selected: false,
    data: {
      agentDefId: "d", name: "Rin", model: "m", cwd: "/repo", prompt: "", agentNumber: 1, executionMode: "live", appliedSkills: [],
      permissionMode: "full", projectId: "p1", runner, resumeSessionId: "before-clear", onPersistSession,
    },
  } as unknown as Parameters<typeof LiveAgentNode>[0];
  render(<LiveAgentNode {...props} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe("LiveAgentNode after /clear", () => {
  beforeEach(() => { onPersistSession.mockClear(); window.localStorage.clear(); });

  it("keeps the conversation its Claude is in now, so Resume opens that one", async () => {
    await mountNode("claude");
    act(() => stopped.emit("canvas:p1:agent-1", "before-clear"));
    expect(onPersistSession).not.toHaveBeenCalled();
    act(() => stopped.emit("canvas:p1:agent-1", "after-clear"));
    expect(onPersistSession.mock.calls).toEqual([["agent-1", "after-clear", true]]);
  });

  // Codex runs its hooks in one shared daemon, so they can name another pane's conversation.
  it("does not follow a Codex hook", async () => {
    await mountNode("codex");
    act(() => stopped.emit("canvas:p1:agent-1", "another"));
    expect(onPersistSession).not.toHaveBeenCalled();
  });
});
