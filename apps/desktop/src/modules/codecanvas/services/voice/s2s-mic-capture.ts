import { createPcmCapture, type PcmCapture } from "@/modules/voice-core/pcm-capture";
import { isS2sSpeechLikeMicChunk, s2sMicChunkRms } from "./s2s-local-barge-in";
import type { S2sAgentAudio } from "./s2s-agent-audio";
import type { S2sSessionRefs, UpdateS2sHealth } from "./s2s-session-types";

/**
 * Live Voice mic capture: opens the 24 kHz PCM16 worklet capture, forwards each chunk to the
 * realtime socket (silence while muted), and triggers the local barge-in on speech over the agent.
 * A generation counter makes sure a mic that opens after its session ended is released, not orphaned.
 */

/** OpenAI-Realtime-compatible providers use 24 kHz PCM16 for BOTH input and output — the mic capture
 *  must resample to this, not the 16 kHz the Deepgram STT path uses, or the model hears the wrong
 *  pitch/speed and its VAD never fires. */
export const S2S_SAMPLE_RATE = 24000;

/** Base64 PCM16 silence the same length as `b64`: all-zero bytes encode as "A", padding unchanged. */
export function muteChunk(b64: string): string {
  return b64.replace(/[^=]/g, "A");
}

export interface S2sMicCaptureDeps extends Pick<S2sSessionRefs, "portRef" | "sessionIdRef" | "autoEndRuntimeRef"> {
  micMutedRef: { current: boolean };
  agentAudio: S2sAgentAudio;
  updateHealth: UpdateS2sHealth;
  /** The mic failed to open for a session still wanting it. */
  onError: (message: string) => void;
}

export interface S2sMicCapture {
  start: () => Promise<void>;
  stop: () => void;
}

export function createS2sMicCapture(deps: S2sMicCaptureDeps): S2sMicCapture {
  const { portRef, sessionIdRef, autoEndRuntimeRef, micMutedRef, agentAudio, updateHealth } = deps;
  let current: PcmCapture | null = null;
  // Monotonic capture generation: bumped whenever capture is stopped/torn down, so an in-flight
  // async `start` can tell its mic is already unwanted and NOT orphan it (P0-2).
  let gen = 0;

  const start = async () => {
    if (current || typeof navigator === "undefined") return;
    const myGen = ++gen; // claim this attempt
    // Mic capture + downsample (24 kHz) + PCM16 + base64 run on the AudioWorklet render thread; the
    // main thread only forwards each chunk to the realtime socket. No spectrum tap in duplex mode.
    let capture: PcmCapture;
    try {
      capture = await createPcmCapture({
        targetRate: S2S_SAMPLE_RATE,
        // Duplex needs the echo canceller: the agent speaks through the same speakers this mic hears,
        // and without it the reply re-triggers server VAD and cancels itself mid-sentence. This is the
        // only path that opts in — see `PcmCaptureOptions.voiceProcessing` for what it costs.
        voiceProcessing: true,
        onChunk: (b64) => {
          if (micMutedRef.current) {
            // Send silence of the same length, not nothing: server VAD still sees a turn end, and
            // muted speech cannot barge in.
            const sid = sessionIdRef.current;
            if (sid) void portRef.current.s2s.send(sid, muteChunk(b64)).catch(() => {});
            return;
          }
          const now = Date.now();
          const level = s2sMicChunkRms(b64); // decoded once; both checks below read it
          if (isS2sSpeechLikeMicChunk(level)) {
            // Mic audio is the earliest evidence that the user is taking a turn. Server VAD can lag
            // behind the first speechy chunks, so local speech must pause completed-turn auto-close
            // before the provider emits `input_audio_buffer.speech_started`.
            autoEndRuntimeRef.current?.markActivity(now);
            autoEndRuntimeRef.current?.markTurnActive();
          }
          agentAudio.maybeLocalBargeIn(b64, level, now);
          const sid = sessionIdRef.current;
          if (sid) void portRef.current.s2s.send(sid, b64).catch(() => {});
        },
      });
    } catch (err) {
      // If teardown already invalidated this capture attempt, the failure belongs to a closed session
      // and must not resurrect UI state. Otherwise surface it and tear down the already-open socket.
      if (gen === myGen) {
        const message = err instanceof Error ? err.message : String(err);
        updateHealth({ mic: "error", lastIssue: message }, true);
        deps.onError(message);
      }
      return;
    }
    // A stop/teardown (or a competing start) ran during the await → this mic is already
    // unwanted. Release it now instead of assigning a capture nobody will ever stop (P0-2).
    if (gen !== myGen) {
      capture.stop();
      return;
    }
    current = capture;
    updateHealth({ mic: "active" }, true);
  };

  const stop = () => {
    gen++; // invalidate any in-flight start
    current?.stop();
    current = null;
  };

  return { start, stop };
}
