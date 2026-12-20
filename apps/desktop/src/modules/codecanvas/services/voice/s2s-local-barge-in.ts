import { decodePcm16Base64 } from "./pcm16-stream-player";

const DEFAULT_RMS_THRESHOLD = 0.08;
const DEFAULT_SPEECH_ACTIVITY_RMS_THRESHOLD = 0.025;
const DEFAULT_MIN_TRIGGER_GAP_MS = 450;

export interface S2sLocalBargeInInput {
  audioBase64: string;
  /** True while/recently after the agent was audible; prevents normal user turns from self-triggering. */
  agentAudioRecent: boolean;
  nowMs: number;
  lastTriggerMs: number;
  /** The chunk's level from {@link s2sMicChunkRms}, when the caller already has it: skips a second decode. */
  rms?: number;
  rmsThreshold?: number;
  minTriggerGapMs?: number;
}

function rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const n = samples[i] / 0x8000;
    sum += n * n;
  }
  return Math.sqrt(sum / samples.length);
}

/** RMS level (0..1) of one base64 PCM16 mic chunk; 0 when it cannot be decoded. Decode once per chunk
 *  and pass the level to both checks — a 40 ms chunk arrives 25 times a second on the main thread. */
export function s2sMicChunkRms(audioBase64: string): number {
  try {
    return rms(decodePcm16Base64(audioBase64));
  } catch {
    return 0;
  }
}

/**
 * Fast client-side barge-in detector for the S2S duplex loop.
 *
 * Server VAD can arrive too late: while it is deciding, the old agent audio keeps playing into the
 * room/mic and sounds like a stuck tape over the user's speech. This local guard cuts playback as
 * soon as a loud mic chunk arrives during/recently after agent audio. It is intentionally conservative
 * (high threshold + rate limit + requires recent agent audio) so ordinary listening does not trip it.
 */
export function isS2sSpeechLikeMicChunk(
  audio: string | number,
  rmsThreshold: number = DEFAULT_SPEECH_ACTIVITY_RMS_THRESHOLD,
): boolean {
  return (typeof audio === "number" ? audio : s2sMicChunkRms(audio)) >= rmsThreshold;
}

export function shouldTriggerS2sLocalBargeIn({
  audioBase64,
  agentAudioRecent,
  nowMs,
  lastTriggerMs,
  rmsThreshold = DEFAULT_RMS_THRESHOLD,
  minTriggerGapMs = DEFAULT_MIN_TRIGGER_GAP_MS,
  rms: level,
}: S2sLocalBargeInInput): boolean {
  if (!agentAudioRecent) return false;
  if (nowMs - lastTriggerMs < minTriggerGapMs) return false;
  return isS2sSpeechLikeMicChunk(level ?? audioBase64, rmsThreshold);
}

/** Loud mic chunks in a row (~40 ms each) before a local barge-in fires. One chunk is not enough:
 *  measured live, a single 0.0835-RMS echo chunk cut the agent's reply 0.9 s in while server VAD
 *  heard no speech at all. Three chunks (~120 ms) is still faster than server VAD. */
export const S2S_LOCAL_BARGE_IN_MIN_LOUD_CHUNKS = 3;

export interface S2sLocalBargeInDetector {
  /** Feed one mic chunk's level; true when this chunk completes a barge-in. */
  feed(input: { rms: number; agentAudioRecent: boolean; nowMs: number }): boolean;
  reset(): void;
}

/** Stateful wrapper over {@link shouldTriggerS2sLocalBargeIn}: requires a run of loud chunks. */
export function createS2sLocalBargeInDetector(
  minLoudChunks: number = S2S_LOCAL_BARGE_IN_MIN_LOUD_CHUNKS,
  rmsThreshold: number = DEFAULT_RMS_THRESHOLD,
): S2sLocalBargeInDetector {
  let streak = 0;
  let lastTriggerMs = 0;
  return {
    feed({ rms, agentAudioRecent, nowMs }) {
      streak = agentAudioRecent && rms >= rmsThreshold ? streak + 1 : 0;
      if (streak < minLoudChunks) return false;
      if (!shouldTriggerS2sLocalBargeIn({ audioBase64: "", rms, agentAudioRecent, nowMs, lastTriggerMs, rmsThreshold })) return false;
      streak = 0;
      lastTriggerMs = nowMs;
      return true;
    },
    reset() {
      streak = 0;
      lastTriggerMs = 0;
    },
  };
}
