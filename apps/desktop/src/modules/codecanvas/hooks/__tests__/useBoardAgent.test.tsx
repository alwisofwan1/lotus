import type { ReactNode } from "react";
import { ReactFlowProvider, useStoreApi, type Node } from "@xyflow/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyThreadState, type ThreadState, type TurnState } from "@/modules/chat/domain/thread-state";
import { clearDraftLedgerForTests, pendingDraftBatches, recordDraftBatch } from "../../services/agent-draw/agent-draw-ledger";
import type { DrawApplication } from "../../services/agent-draw/canvas-draw-runtime";
import { boardAgentStore } from "../../services/board-agent/board-agent-store";
import { useBoardAgent } from "../useBoardAgent";

const chat = vi.hoisted(() => ({
  state: null as unknown,
  createChatThread: vi.fn(async () => ({ id: "t-1" })),
  setChatStrictPermissions: vi.fn(async () => {}),
  renameChatThread: vi.fn(async () => {}),
  sendChatMessage: vi.fn(async (..._args: unknown[]) => {}),
  interruptChatTurn: vi.fn(async () => {}),
  resolveChatInteraction: vi.fn(async (..._args: unknown[]) => {}),
  deleteChatThread: vi.fn(async () => {}),
  savePastedAttachment: vi.fn(),
}));
vi.mock("@/modules/chat/runtime/chat-runtime-client", () => chat);
vi.mock("@/modules/chat/view-model/useChatThread", () => ({ useChatThread: (id: string | null) => ({ state: id ? chat.state : null, rows: [], error: null }) }));

const DRAWING = '```board\n{"title":"Login form","w":300,"h":200}\n{"k":"rect","x":0,"y":0,"w":300,"h":200}\n```';
const turn = (id: string, text: string, status: TurnState["status"] = "completed"): TurnState => ({
  id, input: { text: "draw", clientRequestId: id }, status, error: null, usage: null, startedAt: 1, endedAt: 2,
  items: [{ item: { id: `${id}-m`, kind: "agentMessage", status: "completed", text }, startedAt: 1, endedAt: 2 }],
});
const talk = (turns: TurnState[], more: Partial<ThreadState> = {}): ThreadState => ({ ...emptyThreadState("t-1"), turns, ...more });
const board: Node = { id: "board", type: "frame", position: { x: 0, y: 0 }, width: 1200, height: 700, data: { board: true } };

function setup() {
  const commit = vi.fn((app: DrawApplication) => {
    recordDraftBatch({ batchId: app.batchId, nodeIds: app.createdIds, edgeIds: [], summary: "" });
  });
  const apply = vi.fn();
  const discard = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <ReactFlowProvider initialNodes={[board]}>{children}</ReactFlowProvider>;
  const view = renderHook(() => ({ agent: useBoardAgent({ boardId: "board", cwd: "/tmp/acme-web", open: true, commit, apply, discard }), store: useStoreApi() }), { wrapper });
  return { ...view, commit, apply, discard };
}

beforeEach(() => {
  localStorage.clear();
  boardAgentStore.reset();
  clearDraftLedgerForTests();
  vi.clearAllMocks();
  chat.state = null;
});

const withThread = () => boardAgentStore.update("board", (c) => ({ ...c, threads: { claude: "t-1" } }));

describe("useBoardAgent", () => {
  it("puts a finished drawing on the Board once, as a draft the panel owns", () => {
    withThread();
    chat.state = talk([turn("a", DRAWING)]);
    const { result, rerender, commit } = setup();
    rerender();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0].nodes[0].data.frameId).toBe("board");
    expect(pendingDraftBatches()[0].inPanel).toBe(true);
    expect(result.current.agent.waiting?.id).toBe("a");
  });

  it("draws nothing for a question, a stopped turn or an old drawing that was discarded", () => {
    withThread();
    boardAgentStore.recordTurn("board", "old", { batchId: "x", ids: [], state: "discarded" });
    for (const turns of [[turn("a", "A drawer fits best.")], [turn("a", DRAWING, "interrupted")], [turn("old", DRAWING)]]) {
      chat.state = talk(turns);
      const { commit, unmount } = setup();
      expect(commit).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("starts a hidden thread on the first message and shows the ask at once", async () => {
    const { result } = setup();
    let sent: Promise<boolean>;
    act(() => { sent = result.current.agent.send("a login form", []); });
    expect(result.current.agent.live?.ask).toBe("a login form");
    await act(async () => { expect(await sent).toBe(true); });
    expect(chat.createChatThread).toHaveBeenCalledWith({ cwd: "/tmp/acme-web", runner: "claude", permissionMode: "default" });
    expect(chat.setChatStrictPermissions).toHaveBeenCalledWith("t-1");
    expect(chat.sendChatMessage.mock.calls[0][1]).toMatch(/^<lotus-board>[\s\S]*<\/lotus-board>\n\na login form$/);
  });

  it("says so when the message could not go out", async () => {
    chat.createChatThread.mockRejectedValueOnce(new Error("Claude is not installed"));
    const { result } = setup();
    await act(async () => { expect(await result.current.agent.send("a form", [])).toBe(false); });
    expect(result.current.agent.turns[0]).toMatchObject({ phase: "failed", error: "Claude is not installed" });
  });

  it("the next message applies a drawing that still waits", async () => {
    withThread();
    chat.state = talk([turn("a", DRAWING)]);
    const { result, apply } = setup();
    await act(async () => { await result.current.agent.send("now a drawer", []); });
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("never lets the agent use a tool that asks: every request is declined, once", async () => {
    withThread();
    chat.state = talk([turn("a", "", "running")], {
      interactions: [{ interaction: { id: "ask-1", kind: "toolPermission", itemId: null, toolName: "Bash", input: {}, blockedPath: null }, turnId: "a", requestedAt: 1, resolution: null }],
    });
    const { rerender } = setup();
    rerender();
    await waitFor(() => expect(chat.resolveChatInteraction).toHaveBeenCalledTimes(1));
    expect(chat.resolveChatInteraction.mock.calls[0]).toMatchObject(["t-1", "ask-1", { behavior: "deny" }]);
  });
});
