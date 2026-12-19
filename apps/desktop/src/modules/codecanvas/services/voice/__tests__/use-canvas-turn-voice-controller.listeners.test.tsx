import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeechGate } from "@/modules/voice-core/speech-gate";

// The real useSpeechToText returns a new object every render; so does the bar's `live`.
vi.mock("@/modules/voice-core/use-speech-to-text", () => ({
  useSpeechToText: () => ({
    available: true,
    starting: false,
    recording: false,
    transcribing: false,
    interim: "",
    start: async () => true,
    stop: async () => "",
    cancel: () => {},
  }),
}));
const settings = vi.hoisted(() => ({ open: false, openSettings: () => {}, closeSettings: () => {} }));
vi.mock("@/modules/lotus-settings/lotus-settings-context", () => ({ useLotusSettings: () => settings }));
vi.mock("../../agent-status-registry", () => ({
  agentStatusRegistry: { list: () => [], subscribe: () => () => {} },
}));

import { useCanvasTurnVoiceController } from "../use-canvas-turn-voice-controller";

const stable = {
  setTrace: () => {},
  setText: () => {},
  focusInput: () => {},
  hasCommandVerb: () => true,
  submitQuery: async () => true,
  dispatchDictation: async (_id: string, _name: string, text: string) => ({ text, delivery: "written" as const }),
  runTransform: async () => true,
  getDecoderContext: () => ({ prompt: "", keywords: [], languages: [] }),
  onSpectrum: () => {},
  speechGate: { interrupt: () => {}, open: () => () => {} } as unknown as SpeechGate,
  liveFns: { start: async () => {}, stop: () => {}, interrupt: () => {}, setMicMuted: () => {}, say: () => {} },
};

function options() {
  return {
    nodes: [],
    busy: false,
    // A fresh `live` object with unchanged values, as a parent re-render hands over.
    live: {
      ...stable.liveFns,
      available: true,
      active: false,
      phase: "idle" as const,
      turn: 0,
      providerName: null,
      agentSpeaking: false,
      health: { socket: "idle" as const, mic: "idle" as const, playback: "idle" as const, tools: "idle" as const, audioDeltas: 0 },
      micMuted: false,
      ending: false,
    },
    text: "",
    ...stable,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("useCanvasTurnVoiceController — window listeners", () => {
  it("does not re-arm its keydown listener on a re-render that changed nothing", () => {
    const { rerender } = renderHook(() => useCanvasTurnVoiceController(options()));
    const add = vi.spyOn(window, "addEventListener");
    rerender();
    rerender();
    expect(add.mock.calls.filter(([type]) => type === "keydown")).toEqual([]);
  });

  it("keeps toggleLive the same function across such re-renders", () => {
    const { result, rerender } = renderHook(() => useCanvasTurnVoiceController(options()));
    const first = result.current.toggleLive;
    rerender();
    expect(result.current.toggleLive).toBe(first);
  });
});
