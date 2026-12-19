import type { S2sStreamEvent } from "@/lib/tauri-api";
import type { S2sEvent } from "@/modules/voice-core/s2s-session";
import { translateS2sStreamEvent } from "./s2s-stream-bridge";
import type { S2sLatencyTracker } from "./s2s-latency-tracker";
import type { S2sToolCallRuntime } from "./s2s-tool-call-runtime";
import type { S2sAgentAudio } from "./s2s-agent-audio";
import type { S2sResponseGate } from "./s2s-response-gate";
import type { S2sSessionRefs, UpdateS2sHealth } from "./s2s-session-types";

/**
 * What one event from the CURRENT realtime socket does: barge-in on user speech, gate and account
 * the reply's audio, pass transcripts and tool calls on, and feed the session reducer. The caller
 * drops events from older sockets before they get here.
 */

export interface S2sStreamEventDeps extends Pick<S2sSessionRefs, "optsRef" | "sessionRef" | "healthRef" | "autoEndRuntimeRef"> {
  latencyTrackerRef: { current: S2sLatencyTracker };
  toolCallRuntimeRef: { current: S2sToolCallRuntime | null };
  /** The user's last final transcript and the session turn it came in; `end_conversation` reads it. */
  lastUserFinalRef: { current: { turn: number; text: string } | null };
  agentAudio: S2sAgentAudio;
  responseGate: S2sResponseGate;
  updateHealth: UpdateS2sHealth;
  markActivity: () => void;
  setEnding: (ending: boolean) => void;
  apply: (event: S2sEvent) => void;
}

export function createS2sStreamEventHandler(deps: S2sStreamEventDeps): (ev: S2sStreamEvent) => void {
  const {
    optsRef,
    sessionRef,
    healthRef,
    autoEndRuntimeRef,
    latencyTrackerRef,
    toolCallRuntimeRef,
    lastUserFinalRef,
    agentAudio,
    responseGate,
    updateHealth,
    markActivity,
    setEnding,
    apply,
  } = deps;

  return (ev: S2sStreamEvent) => {
    if (ev.kind !== "closed") markActivity();
    // Barge-in (per OpenAI/Grok WebSocket guidance): the model streams reply audio FASTER than
    // realtime, so `response.done` (→ phase "listening") usually fires while the client is still
    // draining buffered audio. Gating the cut on phase==="agent" misses exactly that window. So
    // whenever the user starts speaking AND the agent is still audible, stop playback NOW. The
    // server (interrupt_response:true) cancels generation; the client owns stopping playback.
    if (ev.kind === "userSpeechStart") {
      optsRef.current.onUserSpeechStart?.();
      updateHealth({ tools: "idle", lastTool: undefined });
      autoEndRuntimeRef.current?.markTurnActive();
      // Talking over the goodbye means the user is not done yet.
      autoEndRuntimeRef.current?.cancelGracefulEnd();
      setEnding(false);
      // Server VAD: interrupt_response=true already cancels the response, and an explicit
      // response.cancel here can race that automatic cancellation and close some providers.
      agentAudio.cut(Date.now(), true);
      apply({ type: "userSpeechStart" });
      latencyTrackerRef.current.beginTurn(sessionRef.current.turn);
      return;
    }
    if (ev.kind === "userSpeechEnd") {
      latencyTrackerRef.current.markSpeechEnd(sessionRef.current.turn);
      agentAudio.onUserSpeechEnd();
    }
    if (ev.kind === "responseDone") {
      responseGate.setOpen(false);
      toolCallRuntimeRef.current?.markResponseDone();
      responseGate.flush();
    }
    // Server VAD starts a response when the user stops talking.
    if (ev.kind === "userSpeechEnd") responseGate.setOpen(true);
    if (ev.kind === "audioDelta") {
      autoEndRuntimeRef.current?.markTurnActive();
      if (!agentAudio.admitDelta(ev.responseId)) return;
      latencyTrackerRef.current.markFirstAudio(sessionRef.current.turn);
      updateHealth({ playback: "playing", audioDeltas: healthRef.current.audioDeltas + 1 });
      agentAudio.recordDeltaBytes(ev.audioBase64);
    }
    const t = translateS2sStreamEvent(ev, sessionRef.current.phase);
    if (t.playAudio) agentAudio.play(t.playAudio);
    if (t.transcript) {
      optsRef.current.onTranscript?.(t.transcript.text, t.transcript.isFinal, {
        speaker: t.transcript.speaker,
        itemId: t.transcript.itemId,
        cumulative: t.transcript.cumulative,
        turn: sessionRef.current.turn,
      });
      if (t.transcript.speaker === "user") {
        optsRef.current.onUserTranscriptProgress?.(t.transcript.text, t.transcript.isFinal, {
          itemId: t.transcript.itemId,
          cumulative: t.transcript.cumulative,
        });
      }
      if (t.transcript.speaker === "user" && t.transcript.isFinal) {
        latencyTrackerRef.current.markTranscriptFinal(sessionRef.current.turn);
        optsRef.current.onFinalUserTranscript?.(t.transcript.text, t.transcript.itemId);
        lastUserFinalRef.current = { turn: sessionRef.current.turn, text: t.transcript.text };
      }
      // The assistant transcript is the only frame that names the item its audio belongs to —
      // `response.output_audio.delta` carries a response id but never an item id.
      if (t.transcript.speaker === "agent" && t.transcript.itemId) agentAudio.nameItem(t.transcript.itemId);
      if (t.transcript.speaker === "agent" && t.transcript.isFinal) {
        optsRef.current.onAgentFinalTranscript?.();
      }
    }
    if (t.transcriptionFailure) {
      // Recoverable and per-item: surface it, never tear the session down over one bad segment.
      optsRef.current.onTranscriptionFailed?.(t.transcriptionFailure);
      updateHealth({ lastIssue: `transcription failed: ${t.transcriptionFailure.message}` });
    }
    if (t.toolCall) toolCallRuntimeRef.current?.handle(t.toolCall);
    if (t.event) apply(t.event);
    if (ev.kind === "agentAudioEnd") agentAudio.onAudioEnd();
  };
}
