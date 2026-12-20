import { describe, expect, it } from "vitest";
import {
  createS2sLocalBargeInDetector,
  isS2sSpeechLikeMicChunk,
  s2sMicChunkRms,
  shouldTriggerS2sLocalBargeIn,
} from "../s2s-local-barge-in";

function pcm16Base64(samples: number[]): string {
  const bytes = new Uint8Array(samples.length * 2);
  samples.forEach((sample, i) => {
    const v = sample < 0 ? 0x10000 + sample : sample;
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = (v >> 8) & 0xff;
  });
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

describe("isS2sSpeechLikeMicChunk", () => {
  it("classifies speech-like local mic audio without requiring recent agent audio", () => {
    expect(isS2sSpeechLikeMicChunk(pcm16Base64(new Array(64).fill(4_000)))).toBe(true);
    expect(isS2sSpeechLikeMicChunk(pcm16Base64(new Array(64).fill(80)))).toBe(false);
    expect(isS2sSpeechLikeMicChunk("not-base64")).toBe(false);
  });
});

describe("shouldTriggerS2sLocalBargeIn", () => {
  it("triggers for loud local mic speech while agent audio is recent", () => {
    const loudSpeech = pcm16Base64(new Array(64).fill(9_000));

    expect(
      shouldTriggerS2sLocalBargeIn({
        audioBase64: loudSpeech,
        agentAudioRecent: true,
        nowMs: 1_000,
        lastTriggerMs: 0,
      }),
    ).toBe(true);
  });

  it("does not trigger for low-level echo/noise", () => {
    const quietEcho = pcm16Base64(new Array(64).fill(350));

    expect(
      shouldTriggerS2sLocalBargeIn({
        audioBase64: quietEcho,
        agentAudioRecent: true,
        nowMs: 1_000,
        lastTriggerMs: 0,
      }),
    ).toBe(false);
  });

  it("does not trigger when no agent audio is recent", () => {
    const loudSpeech = pcm16Base64(new Array(64).fill(12_000));

    expect(
      shouldTriggerS2sLocalBargeIn({
        audioBase64: loudSpeech,
        agentAudioRecent: false,
        nowMs: 1_000,
        lastTriggerMs: 0,
      }),
    ).toBe(false);
  });

  it("rate-limits repeated local barge-in triggers", () => {
    const loudSpeech = pcm16Base64(new Array(64).fill(12_000));

    expect(
      shouldTriggerS2sLocalBargeIn({
        audioBase64: loudSpeech,
        agentAudioRecent: true,
        nowMs: 1_100,
        lastTriggerMs: 1_000,
      }),
    ).toBe(false);
  });

  // The mic chunk is decoded once per 40 ms on the main thread; the level is passed in, not re-decoded.
  it("uses a level the caller already measured instead of decoding the chunk again", () => {
    const loud = pcm16Base64(new Array(64).fill(12_000));
    const level = s2sMicChunkRms(loud);
    expect(isS2sSpeechLikeMicChunk(level)).toBe(true);
    expect(
      shouldTriggerS2sLocalBargeIn({ audioBase64: "not-base64", rms: level, agentAudioRecent: true, nowMs: 1_000, lastTriggerMs: 0 }),
    ).toBe(true);
    expect(s2sMicChunkRms("not-base64")).toBe(0);
  });
});

describe("createS2sLocalBargeInDetector", () => {
  const loud = { rms: 0.0835, agentAudioRecent: true };

  it("ignores one loud chunk: a single echo spike must not cut the reply", () => {
    const detector = createS2sLocalBargeInDetector();
    expect(detector.feed({ ...loud, nowMs: 1_000 })).toBe(false);
    expect(detector.feed({ rms: 0.01, agentAudioRecent: true, nowMs: 1_040 })).toBe(false);
    expect(detector.feed({ ...loud, nowMs: 1_080 })).toBe(false);
  });

  it("fires on the third loud chunk in a row", () => {
    const detector = createS2sLocalBargeInDetector();
    expect(detector.feed({ ...loud, nowMs: 1_000 })).toBe(false);
    expect(detector.feed({ ...loud, nowMs: 1_040 })).toBe(false);
    expect(detector.feed({ ...loud, nowMs: 1_080 })).toBe(true);
  });

  it("never fires without recent agent audio, and keeps the rate limit after a trigger", () => {
    const detector = createS2sLocalBargeInDetector();
    for (let t = 0; t < 5; t++) expect(detector.feed({ rms: 0.5, agentAudioRecent: false, nowMs: 1_000 + t * 40 })).toBe(false);
    [1_000, 1_040, 1_080].forEach((nowMs, i) => expect(detector.feed({ ...loud, nowMs })).toBe(i === 2));
    [1_120, 1_160, 1_200].forEach((nowMs) => expect(detector.feed({ ...loud, nowMs })).toBe(false));
  });
});
