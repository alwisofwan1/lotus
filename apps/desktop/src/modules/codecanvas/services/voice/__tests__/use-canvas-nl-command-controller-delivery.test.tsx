import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { NlResolution } from "../../canvas-nl-command";

const mocks = vi.hoisted(() => ({
  runNlCommand: vi.fn(),
  resolveClarifiedIntents: vi.fn(),
  refineDispatchBatch: vi.fn(async (batch: unknown) => batch),
  send: vi.fn(),
}));

vi.mock("@/lib/tauri-api", () => ({ nlComplete: vi.fn(() => new Promise<string>(() => {})) }));
vi.mock("@/lib/tauri/canvas-agent", () => ({
  createTauriAgentRunner: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
}));
vi.mock("@/lib/hooks/useSttProviderRegistry", () => ({
  useSttProviderRegistry: () => ({ registry: { activeProvider: "browser", providers: [{ id: "browser", language: "en" }] } }),
}));
vi.mock("../../agent-status-registry", () => ({ agentStatusRegistry: { list: () => [] } }));
vi.mock("../../canvas-nl-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../canvas-nl-runner")>()),
  runNlCommand: mocks.runNlCommand,
  resolveClarifiedIntents: mocks.resolveClarifiedIntents,
}));
vi.mock("../../refine-dispatch-prompt", () => ({ refineDispatchBatch: mocks.refineDispatchBatch }));
vi.mock("../../canvas-dispatch-context", () => ({
  buildAgentProfile: vi.fn(),
  gatherDispatchWorkspaceContext: vi.fn(async () => ({})),
}));
vi.mock("../../canvas-agent-messaging", () => ({
  createAgentMessagingDeps: vi.fn(() => ({})),
  sendAgentMessageTracked: mocks.send,
}));

import { useCanvasNlCommandController } from "../use-canvas-nl-command-controller";
import type { SpeechGate } from "@/modules/voice-core/speech-gate";

type Receipt = { agentId: string; state: "written" | "queued" | "failed"; error?: string };

const dispatch = (agentId: string, text: string): NlResolution =>
  ({ effect: { kind: "dispatch", agentId, text }, destructive: false, summary: `Tell ${agentId}`, speak: "" }) as NlResolution;
const closeNode = (nodeId: string): NlResolution =>
  ({ effect: { kind: "command", command: { kind: "close-node", nodeId } }, destructive: true, summary: `Close ${nodeId}`, speak: "" }) as NlResolution;

/** A tracked send whose write receipt arrives `afterMs` later. */
function sendResolvingAfter(afterMs: number, state: Receipt["state"] = "written") {
  return (agentId: string) => ({
    delivered: [agentId],
    queued: [],
    skipped: [],
    initial: [{ agentId, state: "accepted" }],
    completion: new Promise<Receipt[]>((done) => setTimeout(() => done([{ agentId, state, error: state === "failed" ? "write failed" : undefined }]), afterMs)),
  });
}

function setup() {
  const speechGate = { interrupt: vi.fn(), open: vi.fn(() => vi.fn()) } as unknown as SpeechGate;
  const setTrace = vi.fn();
  const setText = vi.fn();
  const onCommandDelivery = vi.fn();
  const runCommand = vi.fn(() => ({ nodeId: undefined }));
  const { result } = renderHook(() =>
    useCanvasNlCommandController({
      nodes: [],
      cwd: "/tmp/project",
      runCommand,
      runApp: vi.fn(() => true),
      speechGate,
      onCommandDelivery,
      setTrace,
      setText,
    }),
  );
  return { result, setTrace, setText, onCommandDelivery, runCommand };
}

const lastTrace = (setTrace: ReturnType<typeof vi.fn>) => setTrace.mock.calls.at(-1)?.[0];

describe("useCanvasNlCommandController — delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.refineDispatchBatch.mockImplementation(async (batch: unknown) => batch);
  });

  it("puts the typed command back in the bar, with the error, when the write failed", async () => {
    mocks.runNlCommand.mockResolvedValue([dispatch("a1", "run the tests")]);
    mocks.send.mockImplementation(sendResolvingAfter(0, "failed"));
    const { result, setTrace, setText } = setup();

    let ok = true;
    await act(async () => {
      ok = await result.current.submitQuery("tell Atlas to run the tests");
    });

    expect(ok).toBe(false);
    expect(setText.mock.calls.map(([text]) => text)).toEqual(["", "tell Atlas to run the tests"]);
    expect(lastTrace(setTrace)).toMatchObject({ tone: "error", text: expect.stringContaining("write failed") });
  });

  it("empties the bar for a command that went through", async () => {
    mocks.runNlCommand.mockResolvedValue([dispatch("a1", "run the tests")]);
    mocks.send.mockImplementation(sendResolvingAfter(0));
    const { result, setText } = setup();

    await act(async () => {
      await result.current.submitQuery("tell Atlas to run the tests");
    });

    expect(setText.mock.calls.map(([text]) => text)).toEqual([""]);
  });

  it("gives N hung receipts one shared deadline, not one each in turn", async () => {
    vi.useFakeTimers();
    mocks.runNlCommand.mockResolvedValue([dispatch("a1", "one"), dispatch("a2", "two"), dispatch("a3", "three")]);
    mocks.send.mockImplementation((agentId: string) => ({
      ...sendResolvingAfter(0)(agentId),
      completion: new Promise<Receipt[]>(() => {}),
    }));
    const { result, setTrace } = setup();

    let done = false;
    await act(async () => {
      void result.current.submitQuery("tell everyone").then(() => { done = true; });
      // One 5 s receipt deadline; waiting for them in turn would take 15 s.
      await vi.advanceTimersByTimeAsync(5_100);
    });

    expect(done).toBe(true);
    expect(lastTrace(setTrace)).toMatchObject({ tone: "error", text: expect.stringContaining("timed out") });
  });

  it("cues a delivery only once its write receipt says written", async () => {
    vi.useFakeTimers();
    mocks.runNlCommand.mockResolvedValue([dispatch("a1", "one"), dispatch("a2", "two")]);
    mocks.send.mockImplementation((agentId: string) =>
      sendResolvingAfter(100, agentId === "a2" ? "failed" : "written")(agentId),
    );
    const { result, onCommandDelivery } = setup();

    await act(async () => {
      void result.current.submitQuery("tell both");
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(onCommandDelivery).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(onCommandDelivery).toHaveBeenCalledTimes(1);
    expect(onCommandDelivery).toHaveBeenCalledWith(expect.objectContaining({ targetNodeId: "a1", outcome: "delivered" }));
  });

  it("confirms a pending action through busy, and shows its error instead of an unhandled rejection", async () => {
    mocks.runNlCommand.mockResolvedValue([closeNode("n1")]);
    const { result, setTrace, runCommand } = setup();
    await act(async () => {
      await result.current.submitQuery("close Atlas");
    });
    expect(result.current.pending).toHaveLength(1);
    runCommand.mockImplementation(() => {
      throw new Error("canvas is gone");
    });

    await act(async () => {
      await result.current.applyPending();
    });

    expect(result.current.pending).toBeNull();
    expect(result.current.busy).toBe(false);
    expect(lastTrace(setTrace)).toEqual({ text: "canvas is gone", tone: "error" });
  });

  it("finishes a clarify pick with the original sentence, not just the ambiguous name", async () => {
    mocks.runNlCommand.mockResolvedValue({
      error: "Which Atlas?",
      clarify: { ambiguousName: "Atlas", question: "Which Atlas?", candidates: [{ id: "a1", label: "Atlas" }, { id: "a2", label: "Atlas" }], intents: [] },
    });
    mocks.resolveClarifiedIntents.mockReturnValue([dispatch("a1", "run the tests")]);
    mocks.send.mockImplementation(sendResolvingAfter(0));
    const { result } = setup();
    await act(async () => {
      await result.current.submitQuery("tell Atlas to run the tests please");
    });
    expect(result.current.clarify).not.toBeNull();

    await act(async () => {
      await result.current.onClarifyPick("a1");
    });

    expect(mocks.refineDispatchBatch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rawQuery: "tell Atlas to run the tests please" }),
    );
    expect(result.current.busy).toBe(false);
  });

  it("lets a second clarify pick run once the first has finished", async () => {
    const clarify = { ambiguousName: "Atlas", question: "Which Atlas?", candidates: [{ id: "a1", label: "Atlas" }], intents: [] };
    mocks.runNlCommand.mockResolvedValue({ error: "Which Atlas?", clarify });
    mocks.resolveClarifiedIntents.mockReturnValue([dispatch("a1", "go")]);
    mocks.send.mockImplementation(sendResolvingAfter(0));
    const { result } = setup();

    for (let round = 0; round < 2; round += 1) {
      await act(async () => {
        await result.current.submitQuery("tell Atlas go");
      });
      await act(async () => {
        await result.current.onClarifyPick("a1");
      });
    }

    expect(mocks.send).toHaveBeenCalledTimes(2);
  });
});
