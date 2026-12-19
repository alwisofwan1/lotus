import { pcm16Base64ByteLength } from "./pcm16-stream-player";
import {
  beginAssistantAudioItem,
  decideBargeInTruncate,
  initialS2sTruncatePolicyState,
  markAssistantAudioItemComplete,
  markTruncateIssued,
  recordEnqueuedAudioBytes,
  recordPlayedAudioBytes,
  PCM16_BYTES_PER_SAMPLE,
} from "./s2s-truncate-policy";
import { shouldTriggerS2sLocalBargeIn } from "./s2s-local-barge-in";
import { warnOnReject } from "./s2s-warn-on-reject";
import type { S2sSessionRefs } from "./s2s-session-types";

/**
 * The agent's reply audio: what plays, what a barge-in drops, and how much of it the user heard.
 *
 * Owns the barge-in quarantine (late deltas of a cancelled reply must not play), the truncate
 * accounting (`conversation.item.truncate` with the heard length) and the end of a reply once its
 * audio both ended and drained. State is plain fields on one instance per hook — never React state,
 * because this runs per audio chunk.
 */

const NO_RESPONSE_ID_BARGE_IN_QUARANTINE_MS = 650;
const NO_RESPONSE_ID_AFTER_USER_END_QUARANTINE_MS = 450;
const LOCAL_BARGE_IN_DROP_MS = 1_100;
const RECENT_AGENT_AUDIO_MS = 1_200;

/** Opt-in playback tracing: set `localStorage.LOTUS_S2S_DEBUG = "1"` in the webview devtools console.
 *  Logs the playback AudioContext state + each delta size so a "no sound" report can be pinned to the
 *  context (suspended/locked) vs. the data (empty deltas) without guessing. */
function s2sPlaybackDebug(): boolean {
  try {
    return typeof localStorage !== "undefined" && !!localStorage.getItem("LOTUS_S2S_DEBUG");
  } catch {
    return false;
  }
}

export interface S2sAgentAudioDeps
  extends Pick<S2sSessionRefs, "portRef" | "sessionIdRef" | "sessionRef" | "playerRef" | "playbackRef" | "autoEndRuntimeRef"> {
  setAgentSpeaking: (speaking: boolean) => void;
  /** A `say` held back while the reply played may go now. */
  flushSay: () => void;
}

export interface S2sAgentAudio {
  /** Every barge-in: drop the old reply's late audio, mute the sink, cut playback, truncate. Only a
   *  manual barge-in sends `cancel`; server VAD runs with interrupt_response and cancels by itself. */
  cut: (now: number, holdUntilUserEnd: boolean, cancel?: boolean) => void;
  /** Mic speech over audible agent audio: cut playback locally, before server VAD notices. */
  maybeLocalBargeIn: (audioBase64: string, rms: number, now: number) => void;
  /** Server VAD says the user stopped: unmute and keep only a short no-response-id quarantine. */
  onUserSpeechEnd: () => void;
  /** False when this delta belongs to a talked-over or cancelled reply and must not play. */
  admitDelta: (responseId: string | undefined) => boolean;
  /** Total the item's enqueued audio — it bounds `audio_end_ms` on barge-in. */
  recordDeltaBytes: (audioBase64: string) => void;
  /** Hand a base64 PCM16 chunk to the player. */
  play: (base64Pcm16: string) => void;
  /** The assistant transcript named the item its audio belongs to. */
  nameItem: (itemId: string) => void;
  /** The provider stopped SENDING the reply (not: the user heard it). */
  onAudioEnd: () => void;
  /** The player drained: finish the reply if its audio already ended. */
  onDrained: () => void;
  /** Forget everything tied to the dropped socket. */
  reset: () => void;
}

export function createS2sAgentAudio(deps: S2sAgentAudioDeps): S2sAgentAudio {
  const { portRef, sessionIdRef, sessionRef, playerRef, playbackRef, autoEndRuntimeRef, setAgentSpeaking } = deps;
  // After a barge-in, providers can still flush audio deltas from the cancelled response. Prefer the
  // provider response id when present so late old-response deltas are dropped even after userSpeechEnd;
  // keep the timing gate for providers that omit response_id.
  let dropReplyAudioUntilUserEnd = false;
  let noResponseIdDropUntilMs = 0;
  let localBargeInDropUntilMs = 0;
  let recentAgentAudioUntilMs = 0;
  let lastLocalBargeInAtMs = 0;
  let lastReplyResponseId: string | null = null;
  const cancelledResponseIds = new Set<string>();
  // Barge-in truncation accounting. `response.cancel` alone leaves the provider believing it said the
  // whole reply; `conversation.item.truncate` tells it how much the user actually HEARD. Audio deltas
  // can arrive before the item id does, so bytes are held in `pendingAssistantBytes` until an
  // assistant transcript names the item, then folded in.
  let truncateState = initialS2sTruncatePolicyState();
  let assistantItemId: string | null = null;
  let pendingAssistantBytes = 0;
  let playedSamplesBaseline = 0;
  /** The provider sent agentAudioEnd for the reply still playing: it finishes when the player drains. */
  let agentAudioEnded = false;

  /**
   * Stop playback and, if the user heard only part of the assistant item, truncate it server-side.
   * Every barge-in path routes through here so none can silently skip the truncate — `player.interrupt()`
   * is called first because it banks the partially-heard segment into `playedSamples`.
   */
  const interruptPlaybackAndTruncate = () => {
    const player = playerRef.current;
    player?.interrupt();
    const itemId = assistantItemId;
    if (!itemId) return; // provider never named the item — no valid truncate is possible
    // `recordPlayedAudioBytes` ACCUMULATES, and this helper reports the item's whole played total, so
    // re-reporting after a truncate was already issued would double-count. `decideBargeInTruncate` is
    // itself idempotent, but keeping the accounting exact means the state stays inspectable.
    if (truncateState.truncatedItemId === itemId) return;
    const playedSamples = Math.max(0, (player?.playedSamples ?? 0) - playedSamplesBaseline);
    truncateState = recordPlayedAudioBytes(truncateState, itemId, playedSamples * PCM16_BYTES_PER_SAMPLE);
    const decision = decideBargeInTruncate(truncateState);
    if (!decision.shouldTruncate) return;
    truncateState = markTruncateIssued(truncateState, decision.itemId);
    const sid = sessionIdRef.current;
    if (sid) warnOnReject(portRef.current.s2s.truncate(sid, decision.itemId, decision.audioEndMs), "truncate");
  };

  const cut = (now: number, holdUntilUserEnd: boolean, cancel = false) => {
    if (holdUntilUserEnd) dropReplyAudioUntilUserEnd = true;
    noResponseIdDropUntilMs = Math.max(noResponseIdDropUntilMs, now + NO_RESPONSE_ID_BARGE_IN_QUARANTINE_MS);
    if (lastReplyResponseId) cancelledResponseIds.add(lastReplyResponseId);
    // Mute even when the scheduler cursor says inactive: WebKit/HTMLMedia can still have a short
    // audible tail, and that tail re-enters the mic as stutter/echo.
    playbackRef.current?.setMuted(true);
    const sid = sessionIdRef.current;
    if (cancel && sid) warnOnReject(portRef.current.s2s.interrupt(sid), "interrupt");
    agentAudioEnded = false;
    // Truncate AFTER cancel, per the realtime docs' ordering for an interrupted response.
    interruptPlaybackAndTruncate();
    setAgentSpeaking(false);
  };

  /** The reply's audio ended AND played out: the item is complete and the floor is free. */
  const finishReply = () => {
    agentAudioEnded = false;
    truncateState = markAssistantAudioItemComplete(truncateState, assistantItemId);
    assistantItemId = null;
    pendingAssistantBytes = 0;
    setAgentSpeaking(false);
    deps.flushSay(); // a `say` held back while the reply played goes now
    // An `end_conversation` farewell just finished playing — close now instead of dangling.
    if (autoEndRuntimeRef.current?.hasPendingGracefulEnd()) autoEndRuntimeRef.current.finalizeGracefulEnd();
  };

  const maybeLocalBargeIn = (audioBase64: string, rms: number, now: number) => {
    if (
      shouldTriggerS2sLocalBargeIn({
        audioBase64,
        rms,
        agentAudioRecent: now < recentAgentAudioUntilMs || !!playerRef.current?.active,
        nowMs: now,
        lastTriggerMs: lastLocalBargeInAtMs,
      })
    ) {
      lastLocalBargeInAtMs = now;
      localBargeInDropUntilMs = now + LOCAL_BARGE_IN_DROP_MS;
      cut(now, false);
    }
  };

  const onUserSpeechEnd = () => {
    dropReplyAudioUntilUserEnd = false;
    playbackRef.current?.setMuted(false);
    noResponseIdDropUntilMs = Math.max(noResponseIdDropUntilMs, Date.now() + NO_RESPONSE_ID_AFTER_USER_END_QUARANTINE_MS);
  };

  const admitDelta = (responseId: string | undefined): boolean => {
    // Never play model audio while server VAD says the user has the floor. Any delta in this
    // window is a race/tail and causes the audible "stuck tape" talk-over artifact.
    if (sessionRef.current.phase === "user" || Date.now() < localBargeInDropUntilMs) {
      return false;
    }
    if (responseId && cancelledResponseIds.has(responseId)) {
      return false;
    }
    if (!responseId && (dropReplyAudioUntilUserEnd || Date.now() < noResponseIdDropUntilMs)) {
      return false;
    }
    if (responseId) {
      lastReplyResponseId = responseId;
    }
    recentAgentAudioUntilMs = Date.now() + RECENT_AGENT_AUDIO_MS;
    return true;
  };

  const recordDeltaBytes = (audioBase64: string) => {
    // Deltas that arrive before the item is named are held and folded in once it is.
    const bytes = pcm16Base64ByteLength(audioBase64);
    const itemId = assistantItemId;
    if (itemId) {
      truncateState = recordEnqueuedAudioBytes(truncateState, itemId, bytes);
    } else {
      pendingAssistantBytes += bytes;
    }
  };

  const play = (base64Pcm16: string) => {
    playbackRef.current?.setMuted(false);
    if (s2sPlaybackDebug()) {
      console.info("[s2s] playAudio", { bytes: base64Pcm16.length, active: playerRef.current?.active });
    }
    playerRef.current?.enqueue(base64Pcm16);
    agentAudioEnded = false;
    setAgentSpeaking(true);
  };

  const nameItem = (itemId: string) => {
    if (assistantItemId === itemId) return;
    assistantItemId = itemId;
    playedSamplesBaseline = playerRef.current?.playedSamples ?? 0;
    truncateState = beginAssistantAudioItem(truncateState, itemId);
    if (pendingAssistantBytes > 0) {
      truncateState = recordEnqueuedAudioBytes(truncateState, itemId, pendingAssistantBytes);
      pendingAssistantBytes = 0;
    }
  };

  const onAudioEnd = () => {
    autoEndRuntimeRef.current?.markAgentAudioEnd();
    playerRef.current?.end?.(); // flush the reply's trailing audio segment immediately
    // agentAudioEnd means the provider stopped SENDING, not that the user heard it: buffered audio
    // usually still plays, and a barge-in in that window still has a tail to truncate. The reply
    // finishes now only if nothing is queued; otherwise when the player reports it drained.
    agentAudioEnded = true;
    if (!playerRef.current?.active) finishReply();
  };

  const onDrained = () => {
    if (agentAudioEnded) finishReply();
  };

  const reset = () => {
    dropReplyAudioUntilUserEnd = false;
    noResponseIdDropUntilMs = 0;
    localBargeInDropUntilMs = 0;
    recentAgentAudioUntilMs = 0;
    lastLocalBargeInAtMs = 0;
    lastReplyResponseId = null;
    cancelledResponseIds.clear();
    // A new socket (and a new player) makes the old item and played-sample baseline meaningless.
    truncateState = initialS2sTruncatePolicyState();
    assistantItemId = null;
    pendingAssistantBytes = 0;
    playedSamplesBaseline = 0;
    agentAudioEnded = false;
  };

  return { cut, maybeLocalBargeIn, onUserSpeechEnd, admitDelta, recordDeltaBytes, play, nameItem, onAudioEnd, onDrained, reset };
}
