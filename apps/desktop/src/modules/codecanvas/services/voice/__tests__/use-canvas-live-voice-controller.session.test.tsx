import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvasLiveVoiceController } from "../use-canvas-live-voice-controller";

interface ToolCall {
  callId: string;
  name: string;
  args: Record<string, unknown>;
}

const harness = vi.hoisted(() => ({
  onFinalUserTranscript: undefined as undefined | ((text: string) => void),
  onConciergeAction: undefined as undefined | ((action: unknown, call: ToolCall) => unknown),
  executed: [] as ToolCall[],
  // One stable session, like useS2sSession's stable callbacks.
  session: {
    available: true,
    active: false,
    phase: "idle",
    turn: 1,
    providerName: "Fake",
    agentSpeaking: false,
    health: { socket: "idle", mic: "idle", playback: "idle", tools: "idle", audioDeltas: 0 },
    start: () => Promise.resolve(),
    stop: () => {},
    interrupt: () => {},
    micMuted: false,
    setMicMuted: () => {},
    ending: false,
    say: () => {},
  },
}));

vi.mock("@/lib/agent-naming", () => ({ currentNamePool: () => ["Skye"] }));
vi.mock("@/lib/hooks/useTtsProviderRegistry", () => ({
  useTtsProviderRegistry: () => ({ registry: { output: { verbosity: "normal" } }, loading: false, error: null, refresh: vi.fn() }),
}));
vi.mock("../../agent-status-registry", () => ({ agentStatusRegistry: { list: () => [] } }));
vi.mock("../s2s-canvas-tool-executor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../s2s-canvas-tool-executor")>()),
  executeS2sCanvasToolCall: (call: ToolCall) => {
    harness.executed.push(call);
    return { ok: true, summary: "Sent", speak: "Sent." };
  },
}));
vi.mock("../use-command-bar-live-voice", () => ({
  useCommandBarLiveVoice: (options: { onFinalUserTranscript?: (text: string) => void; onConciergeAction?: (a: unknown, c: ToolCall) => unknown }) => {
    harness.onFinalUserTranscript = options.onFinalUserTranscript;
    harness.onConciergeAction = options.onConciergeAction;
    return { ...harness.session }; // a new object each render, like the real hook
  },
}));

const options = { nodes: [], cwd: "/repo", runCommand: vi.fn(), runApp: vi.fn(), setTrace: vi.fn() };

beforeEach(() => {
  harness.executed = [];
});

describe("useCanvasLiveVoiceController — session boundaries", () => {
  it("a risky message held for a yes in one session cannot be confirmed in the next", async () => {
    const { result } = renderHook(() => useCanvasLiveVoiceController(options));
    await act(async () => {
      harness.onFinalUserTranscript?.("Ask Codex to push the branch to main.");
      await harness.onConciergeAction?.({}, { callId: "r1", name: "dispatch", args: { target: "Codex", task: "Push the branch to main.", risky: "high" } });
    });
    expect(harness.executed).toEqual([]); // held for "Should I send it?"

    // End, then a new session: the user says yes to something they were never asked in this one.
    await act(async () => {
      await result.current.live.start();
    });
    await act(async () => {
      await harness.onConciergeAction?.({}, { callId: "r2", name: "dispatch", args: { target: "Codex", task: "yes", confirm: true } });
    });

    expect(harness.executed.map((call) => String(call.args.task))).not.toContainEqual(expect.stringMatching(/push the branch/i));
  });

  it("returns the same live object while nothing in it changed", () => {
    const { result, rerender } = renderHook(() => useCanvasLiveVoiceController(options));
    const first = result.current.live;
    rerender();
    expect(result.current.live).toBe(first);
  });
});
