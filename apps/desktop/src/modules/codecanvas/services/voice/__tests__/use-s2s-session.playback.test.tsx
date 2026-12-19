import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { S2sStreamEvent } from "@/lib/tauri-api";
import { createFakeTauriVoicePort, type FakeTauriVoicePort } from "@/modules/voice-core/testing/fake-tauri-voice-port";
import { VoicePortProvider } from "@/modules/voice-core/voice-port-context";

// The REAL streaming player on a fake audio clock: what the hook reads from it (played samples, the
// drained signal) is exactly what these tests are about, so only the Web Audio sink is faked.
const audio = vi.hoisted(() => ({ clock: 0 }));
vi.mock("../s2s-playback", async () => {
  const { createPcm16StreamPlayer } = await import("../pcm16-stream-player");
  return {
    createS2sPlayback: (rate: number, _diag: unknown, options: Parameters<typeof createPcm16StreamPlayer>[2]) => ({
      player: createPcm16StreamPlayer({ now: () => audio.clock, play: () => ({ stop: () => {} }) }, rate, options),
      setMuted: () => {},
      dispose: () => {},
    }),
  };
});

const mic = vi.hoisted(() => ({ onChunk: undefined as undefined | ((b64: string) => void) }));
vi.mock("@/modules/voice-core/pcm-capture", () => ({
  createPcmCapture: (opts: { onChunk: (b64: string) => void }) => {
    mic.onChunk = opts.onChunk;
    return Promise.resolve({ stop: () => {} });
  },
}));

import { useS2sSession } from "../use-s2s-session";

/** base64 PCM16 of `n` samples at `value`. */
function pcm(n: number, value = 1): string {
  let bin = "";
  for (let i = 0; i < n; i++) bin += String.fromCharCode(value & 0xff, (value >> 8) & 0xff);
  return btoa(bin);
}

let fake: FakeTauriVoicePort;
const wrapper = ({ children }: { children: ReactNode }) => <VoicePortProvider port={fake.port}>{children}</VoicePortProvider>;
const emit = (event: { kind: string; [field: string]: unknown }) =>
  act(() => fake.emitS2sStream("s2s-1", event as unknown as S2sStreamEvent));
const calls = (method: string) => fake.calls.filter((call) => call.method === method).map((call) => call.args);

async function startSession() {
  let renders = 0;
  const hook = renderHook(
    () => {
      renders++;
      return useS2sSession({ providerId: "openai" });
    },
    { wrapper },
  );
  await act(async () => {
    await hook.result.current.start();
    await Promise.resolve();
  });
  return { ...hook, renders: () => renders };
}

beforeEach(() => {
  audio.clock = 0;
  mic.onChunk = undefined;
  fake = createFakeTauriVoicePort();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useS2sSession — playback bookkeeping", () => {
  it("barge-in truncates the item to what the user heard", async () => {
    const { result } = await startSession();
    emit({ kind: "audioDelta", audioBase64: pcm(2400), responseId: "r1" }); // 100 ms
    emit({ kind: "transcript", text: "Here is", isFinal: false, speaker: "agent", itemId: "item-1" });
    audio.clock = 0.05;
    emit({ kind: "userSpeechStart" });

    expect(calls("s2s.truncate")).toEqual([["s2s-1", "item-1", 50]]);
    expect(result.current.agentSpeaking).toBe(false);
  });

  it("keeps speaking until buffered audio plays out, then sends a say held back meanwhile", async () => {
    vi.useFakeTimers();
    const { result } = await startSession();
    emit({ kind: "audioDelta", audioBase64: pcm(4800), responseId: "r1" }); // 200 ms
    emit({ kind: "agentAudioEnd" });
    expect(result.current.agentSpeaking).toBe(true); // provider done sending, the user still hears it

    act(() => result.current.say("The build is done."));
    expect(calls("s2s.say")).toEqual([]);

    audio.clock = 0.25;
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.agentSpeaking).toBe(false);
    expect(calls("s2s.say")).toEqual([["s2s-1", "The build is done."]]);
  });

  it("an audio chunk re-renders nothing once playback is already showing as playing", async () => {
    const { result, rerender, renders } = await startSession();
    emit({ kind: "audioDelta", audioBase64: pcm(240), responseId: "r1" });
    const afterFirst = renders();
    for (let i = 0; i < 10; i++) emit({ kind: "audioDelta", audioBase64: pcm(240), responseId: "r1" });
    // React may render once more before it bails out on an unchanged state; never once per chunk.
    expect(renders() - afterFirst).toBeLessThanOrEqual(1);

    rerender();
    expect(result.current.health.audioDeltas).toBe(11); // the tooltip still counts every chunk
  });

  it("decodes each mic chunk once while the agent is audible", async () => {
    await startSession();
    await waitFor(() => expect(mic.onChunk).toBeDefined());
    emit({ kind: "audioDelta", audioBase64: pcm(24_000), responseId: "r1" }); // the agent is talking
    const atob = vi.spyOn(globalThis, "atob");
    act(() => mic.onChunk!(pcm(960, 50)));
    expect(atob).toHaveBeenCalledTimes(1);
  });
});
