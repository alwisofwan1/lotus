import type { ReactNode } from "react";
import { ReactFlowProvider, useStoreApi, type Node } from "@xyflow/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyThreadState, type ThreadState, type TurnState } from "@/modules/chat/domain/thread-state";
import { applyDrawApplication } from "../../services/agent-draw/canvas-draw-commit";
import type { DrawApplication } from "../../services/agent-draw/canvas-draw-runtime";
import { boardAgentStore } from "../../services/board-agent/board-agent-store";
import { useBoardAgent } from "../useBoardAgent";

const chat = vi.hoisted(() => ({
  state: null as unknown,
  createChatThread: vi.fn(async () => ({ id: "t-1" })),
  setChatStrictPermissions: vi.fn(async () => {}),
  renameChatThread: vi.fn(async () => {}),
  setChatModel: vi.fn(async () => {}),
  attachmentForReading: vi.fn(async (_thread: string, file: { path: string }) => ({ ...file, path: `${file.path}.md` })),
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
  const commit = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <ReactFlowProvider initialNodes={[board]}>{children}</ReactFlowProvider>;
  const view = renderHook(() => {
    const store = useStoreApi();
    commit.mockImplementation((app: DrawApplication) => {
      const { nodes, edges } = store.getState();
      store.getState().setNodes(applyDrawApplication(nodes, edges, app).nodes);
    });
    return { agent: useBoardAgent({ boardId: "board", cwd: "/tmp/acme-web", open: true, onPointer: () => {}, commit }), store };
  }, { wrapper });
  return { ...view, commit };
}

beforeEach(() => {
  localStorage.clear();
  boardAgentStore.reset();
  vi.clearAllMocks();
  chat.state = null;
});

const withThread = () => boardAgentStore.update("board", (c) => ({ ...c, threads: { claude: "t-1" } }));

describe("useBoardAgent", () => {
  it("lands a page, changes it in its own node, and says when a change does not fit", () => {
    const edit = (find: string) => `\`\`\`edit\n{"replace":"D1"}\n<<<<\n${find}\n====\n<h1>Hello</h1>\n>>>>\n\`\`\``;
    const page = turn("a", '```page\n{"title":"Login","w":340,"h":520}\n<h1>Hi</h1>\n```');
    withThread();
    chat.state = talk([page]);
    const { result, rerender, commit } = setup();
    rerender();
    const pages = () => result.current.store.getState().nodes.filter((n) => n.type === "shape");
    expect(pages()).toMatchObject([{ width: 340, height: 520, data: { shape: "page", areaLabel: "Login" } }]);
    const { id } = pages()[0];

    chat.state = talk([page, turn("b", edit("<h1>Hi</h1>"))]);
    rerender();
    expect(pages()).toMatchObject([{ id, data: { text: expect.stringContaining("Hello") } }]);
    expect(result.current.agent.turns[1]).toMatchObject({ status: "on-board", version: 2, canUndo: true });

    chat.state = talk([page, turn("b", edit("<h1>Hi</h1>")), turn("c", edit("<h2>"))]);
    rerender();
    rerender();
    expect(commit).toHaveBeenCalledTimes(2);
    expect(result.current.agent.turns[2]).toMatchObject({ status: "unfit" });
    expect(result.current.agent.turns[1].canUndo).toBe(true);
  });

  it("puts a finished drawing on the Board once, at once, with an Undo that takes it off", () => {
    withThread();
    chat.state = talk([turn("a", DRAWING)]);
    const { result, rerender, commit } = setup();
    rerender();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0].nodes[0].data.frameId).toBe("board");
    expect(commit.mock.calls[0][0].draft).toBe(false);
    expect(result.current.agent.turns[0]).toMatchObject({ status: "on-board", current: true, canUndo: true, version: null });

    act(() => result.current.agent.undo("a"));
    expect(result.current.store.getState().nodes.map((n) => n.id)).toEqual(["board"]);
    expect(result.current.agent.turns[0]).toMatchObject({ status: "undone", canUndo: false, canReturn: true });

    act(() => result.current.agent.peek("a"));
    expect(result.current.agent.ink).toMatchObject({ who: null, shapes: [{ k: "rect" }] });

    act(() => result.current.agent.restore("a"));
    expect(result.current.agent.turns[0]).toMatchObject({ status: "on-board", canUndo: true });
    expect(result.current.agent.ink).toBeNull();
  });

  it("draws nothing for a question, a stopped turn or an old drawing that was discarded", () => {
    withThread();
    boardAgentStore.update("board", (c) => ({ ...c, turns: { old: { ids: [], state: "discarded" } } }));
    for (const turns of [[turn("a", "A drawer fits best.")], [turn("a", DRAWING, "interrupted")], [turn("old", DRAWING)]]) {
      chat.state = talk(turns);
      const { commit, unmount } = setup();
      expect(commit).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("tells a drawing too old to bring back from one the user deleted", () => {
    withThread();
    boardAgentStore.update("board", (c) => ({ ...c, turns: { a: { ids: [], state: "drawn" }, b: { ids: ["x"], state: "drawn" } } }));
    chat.state = talk([turn("a", DRAWING), turn("b", DRAWING)]);
    expect(setup().result.current.agent.turns.map((t) => [t.status, t.canReturn])).toEqual([["expired", false], ["gone", false]]);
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

  it("starts on the picked model, and moves to another one only with the next message", async () => {
    const { result } = setup();
    const send = () => act(async () => { expect(await result.current.agent.send("draw it", [])).toBe(true); });
    act(() => result.current.agent.setModel({ model: "sonnet", label: "Sonnet 5.6", effort: null }));
    await send();
    expect(chat.createChatThread).toHaveBeenCalledWith(expect.objectContaining({ runner: "claude", model: "sonnet", effort: null }));
    expect(chat.setChatModel).not.toHaveBeenCalled();

    chat.state = talk([turn("a", "Done.")]);
    act(() => result.current.agent.setModel({ model: "haiku", label: "Haiku 5.5 · Low", effort: "low" }));
    expect(chat.setChatModel).not.toHaveBeenCalled();
    const { result: later } = setup();
    for (let i = 0; i < 2; i += 1) {
      await act(async () => { await later.current.agent.send("again", []); });
    }
    expect(chat.setChatModel.mock.calls).toEqual([["t-1", "haiku", "Haiku 5.5 · Low", "low"]]);
  });

  it("keeps a model per Board and per agent, and starts a new Board with the last ones", () => {
    boardAgentStore.setModel("board", "claude", { model: "opus", label: "Opus 5.6", effort: null });
    boardAgentStore.setModel("board", "codex", { model: "gpt-6-sol", label: "GPT-6-Sol · High", effort: "high" });
    boardAgentStore.setModel("other", "claude", { model: "haiku", label: "Haiku 5.5", effort: null });
    boardAgentStore.reset();
    const models = (id: string) => [boardAgentStore.get(id).models?.claude?.model, boardAgentStore.get(id).models?.codex?.model];
    expect(models("board")).toEqual(["opus", "gpt-6-sol"]);
    expect(models("other")).toEqual(["haiku", "gpt-6-sol"]);
    expect(models("new")).toEqual(["haiku", "gpt-6-sol"]);
  });

  it("sends an Office file as its text, and nothing when it cannot be opened", async () => {
    const file = { kind: "file" as const, path: "/tmp/plan.docx", name: "plan.docx", mimeType: null, sizeBytes: 10 };
    const { result } = setup();
    await act(async () => { expect(await result.current.agent.send("draw it", [file])).toBe(true); });
    expect(chat.attachmentForReading).toHaveBeenCalledWith("t-1", file);
    expect(chat.sendChatMessage.mock.calls[0][3]).toEqual([{ ...file, path: "/tmp/plan.docx.md" }]);

    chat.attachmentForReading.mockRejectedValueOnce(new Error("plan.docx could not be opened"));
    const { result: second } = setup();
    await act(async () => { expect(await second.current.agent.send("again", [file])).toBe(false); });
    expect(chat.sendChatMessage).toHaveBeenCalledTimes(1);
    expect(second.current.agent.turns.at(-1)?.error).toBe("plan.docx could not be opened");
  });

  it("says so when the message could not go out", async () => {
    chat.createChatThread.mockRejectedValueOnce(new Error("Claude is not installed"));
    const { result } = setup();
    await act(async () => { expect(await result.current.agent.send("a form", [])).toBe(false); });
    expect(result.current.agent.turns[0]).toMatchObject({ phase: "failed", error: "Claude is not installed" });
  });

  it("shows what was sent along, and the file the agent reads", async () => {
    withThread();
    const file = { kind: "file" as const, path: "/tmp/docs/policy.pdf", name: "policy.pdf", mimeType: null, sizeBytes: 10 };
    const reading = (item: object): TurnState => ({ ...turn("a", "", "running"), input: { text: "draw", clientRequestId: "a", attachments: [file] }, items: [{ item: { id: "i", status: "running", ...item } as never, startedAt: 1, endedAt: null }] });
    for (const item of [{ kind: "fileRead", path: file.path, lineCount: null }, { kind: "command", command: "pdftotext /tmp/docs/policy.pdf -", description: null, output: null }]) {
      chat.state = talk([reading(item)]);
      const { result, unmount } = setup();
      expect(result.current.agent.live).toMatchObject({ files: [file], reading: "policy.pdf" });
      unmount();
    }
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
