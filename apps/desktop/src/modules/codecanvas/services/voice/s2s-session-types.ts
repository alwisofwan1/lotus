import type { S2sSession } from "@/modules/voice-core/s2s-session";
import type { TauriVoicePort } from "@/modules/voice-core/tauri-voice-port";
import type { S2sToolCall, S2sTranscriptionFailure } from "./s2s-stream-bridge";
import type { Pcm16StreamPlayer } from "./pcm16-stream-player";
import type { S2sPlayback } from "./s2s-playback";
import type { ConciergeAction, RealtimeTool } from "./s2s-concierge-bridge";
import type { S2sAutoEndPolicy, S2sAutoEndReason } from "./s2s-auto-end-policy";
import type { S2sAutoEndRuntime } from "./s2s-auto-end-runtime";

/**
 * The Voice-to-Voice session's public types (the handle `useS2sSession` returns, its options, its
 * health snapshot) and the shared refs its pieces read. `use-s2s-session.ts` re-exports the public
 * ones, so importers keep importing from there.
 */

export type S2sSocketHealth = "idle" | "connecting" | "connected" | "closed" | "error";
export type S2sMicHealth = "idle" | "starting" | "active" | "error";
export type S2sPlaybackHealth = "idle" | "ready" | "playing" | "error";
export type S2sToolHealth = "idle" | "running" | "ok" | "error";

export interface S2sHealthSnapshot {
  socket: S2sSocketHealth;
  mic: S2sMicHealth;
  playback: S2sPlaybackHealth;
  tools: S2sToolHealth;
  audioDeltas: number;
  nativeQueueUsed?: number;
  nativeDroppedAudioChunks?: number;
  lastIssue?: string;
  lastTool?: string;
}

export const INITIAL_HEALTH: S2sHealthSnapshot = {
  socket: "idle",
  mic: "idle",
  playback: "idle",
  tools: "idle",
  audioDeltas: 0,
};

export type UpdateS2sHealth = (patch: Partial<S2sHealthSnapshot>, record?: boolean) => void;

export interface S2sSessionHandle {
  session: S2sSession;
  /** True while the model is actively speaking (audio scheduled ahead of the clock). */
  agentSpeaking: boolean;
  /** Sanitized live health for UI/status/diagnostics — no audio, transcript, ids, or secrets. */
  health: S2sHealthSnapshot;
  start: () => Promise<void>;
  stop: () => void;
  /** Manual barge-in (e.g. a push-to-talk key) in addition to server-VAD detection. */
  interrupt: () => void;
  /** The user's own mic is muted: the agent keeps talking, nothing the room says reaches it. */
  micMuted: boolean;
  setMicMuted: (muted: boolean) => void;
  /** The model accepted a sign-off and is saying goodbye; the session closes when it finishes. */
  ending: boolean;
  /** Has the model speak about `text` (a late result) once nobody is talking. Dropped with no session. */
  say: (text: string) => void;
}

/** Who a transcript fragment is from and where it belongs. `turn` is the session turn it arrived in. */
export interface S2sTranscriptMeta {
  speaker?: "user" | "agent";
  itemId?: string;
  /** The text replaces what was heard for the item so far (xAI `…updated`). */
  cumulative?: boolean;
  turn: number;
}

export interface UseS2sSessionOpts {
  providerId: string;
  /** System instructions for the realtime voice persona. */
  instructions?: string;
  /** Display-only transcript fragments (both sides). */
  onTranscript?: (text: string, isFinal: boolean, meta: S2sTranscriptMeta) => void;
  /** Server-VAD boundary for a new user turn; lets authoritative consumers invalidate prior input. */
  onUserSpeechStart?: () => void;
  /** Partial and final user STT progress, used only to adapt the short transcript/tool race wait.
   *  `itemId` identifies the realtime item, letting a cumulative provider's refined text REPLACE the
   *  item's earlier text instead of being appended to it. */
  onUserTranscriptProgress?: (
    text: string,
    isFinal: boolean,
    meta?: { itemId?: string; cumulative?: boolean },
  ) => void;
  /** Final user speech only; authoritative input for delegation compilation. */
  onFinalUserTranscript?: (text: string, itemId?: string) => void;
  /** One input transcription attempt failed. Recoverable and per-item — the session keeps running. */
  onTranscriptionFailed?: (failure: S2sTranscriptionFailure) => void;
  /** The model finished a full spoken reply — an uninterrupted agent turn. Barge-ins cancel the reply
   *  before its final transcript, so this intentionally does NOT fire for them. */
  onAgentFinalTranscript?: () => void;
  /** Caller-provided realtime tools. If omitted, the legacy concierge MCP tools are advertised. */
  realtimeTools?: RealtimeTool[];
  /** When set, the concierge tools are advertised and each tool call is resolved to a local/MCP action
   *  and handed to this callback (the shell performs the actual canvas/MCP operation). */
  onConciergeAction?: (action: ConciergeAction, call: S2sToolCall) => unknown | Promise<unknown>;
  /** True while the app is waiting for a short user clarification, giving auto-idle a longer grace. */
  hasPendingClarification?: boolean;
  /** Called after client-side auto-end closes the live session through the normal teardown path. */
  onAutoEnd?: (reason: S2sAutoEndReason, message: string) => void;
  /** Auto-end thresholds. Defaults to {@link S2S_AUTO_END_DEFAULTS}; the canvas passes a policy derived
   *  from the "auto-close after each command" preference so users can keep the session open across turns. */
  autoEndPolicy?: S2sAutoEndPolicy;
  /** Wait before the silent reconnect after a drop. Defaults to {@link RECONNECT_DELAY_MS}. */
  reconnectDelayMs?: number;
}

type Ref<T> = { current: T };

/** The hook's long-lived refs that its extracted pieces read. Each piece picks only what it needs. */
export interface S2sSessionRefs {
  portRef: Ref<TauriVoicePort>;
  optsRef: Ref<UseS2sSessionOpts>;
  sessionIdRef: Ref<string | null>;
  sessionRef: Ref<S2sSession>;
  playerRef: Ref<Pcm16StreamPlayer | null>;
  playbackRef: Ref<S2sPlayback | null>;
  healthRef: Ref<S2sHealthSnapshot>;
  autoEndRuntimeRef: Ref<S2sAutoEndRuntime | null>;
}
