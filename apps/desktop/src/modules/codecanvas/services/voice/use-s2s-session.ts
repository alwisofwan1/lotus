"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTauriVoicePort } from "@/modules/voice-core/voice-port-context";
import {
  initialS2sSession,
  reduceS2sSession,
  type S2sEvent,
  type S2sSession,
} from "@/modules/voice-core/s2s-session";
import type { Pcm16StreamPlayer } from "./pcm16-stream-player";
import { createS2sPlayback, type S2sPlayback } from "./s2s-playback";
import { s2sEndRefusal } from "./s2s-end-conversation";
import { createChimePlayer, LIVE_VOICE_END_SOUND_SRC, type ChimePlayer } from "@/modules/voice-core/agent-done-chime";
import { recordS2sVoiceLatencyDiagnostic } from "./s2s-voice-diagnostics";
import { createS2sLatencyTracker } from "./s2s-latency-tracker";
import { createS2sToolCallRuntime, type S2sToolCallRuntime } from "./s2s-tool-call-runtime";
import { warnOnReject } from "./s2s-warn-on-reject";
import { toRealtimeTools } from "./s2s-concierge-bridge";
import { createS2sAutoEndRuntime, type S2sAutoEndRuntime } from "./s2s-auto-end-runtime";
import { INITIAL_HEALTH, type S2sSessionHandle, type UseS2sSessionOpts } from "./s2s-session-types";
import { createS2sNativeDiagnostics, useS2sHealth, type S2sNativeDiagnostics } from "./use-s2s-health";
import { createS2sResponseGate, type S2sResponseGate } from "./s2s-response-gate";
import { createS2sAgentAudio, type S2sAgentAudio } from "./s2s-agent-audio";
import { createS2sMicCapture, S2S_SAMPLE_RATE, type S2sMicCapture } from "./s2s-mic-capture";
import { createS2sStreamEventHandler } from "./s2s-stream-event-handler";

export type {
  S2sHealthSnapshot,
  S2sMicHealth,
  S2sPlaybackHealth,
  S2sSessionHandle,
  S2sSocketHealth,
  S2sToolHealth,
  S2sTranscriptMeta,
  UseS2sSessionOpts,
} from "./s2s-session-types";
export { muteChunk } from "./s2s-mic-capture";

/**
 * Voice-to-Voice duplex session hook — the thin imperative shell that binds the tested cores:
 * `reduceS2sSession` (state), `translateS2sStreamEvent` (transport→state mapping), the streaming
 * PCM16 player (playback), the Rust `s2s_stream_*` transport, and Web Audio mic capture. All
 * decisions live in those pure modules; this hook only carries out the effects.
 *
 * This file owns the connection lifecycle (start, silent reconnect, context refresh, teardown) and
 * composes the pieces: health (`use-s2s-health`), reply audio + barge-in truncate (`s2s-agent-audio`),
 * mic capture (`s2s-mic-capture`), the one-response gate + `say` queue (`s2s-response-gate`) and the
 * per-event handling (`s2s-stream-event-handler`).
 *
 * ADDITIVE: nothing here runs unless the caller (gated by `resolveS2sEngagement`) starts a session.
 * The turn-based STT/TTS hooks are untouched.
 */

/** Quiet time before a changed Live Voice context (instructions/tools) is sent to the provider. */
const CONTEXT_UPDATE_DEBOUNCE_MS = 400;
/** Wait before the one silent reconnect, so a short network blip can pass before the new socket opens. */
const RECONNECT_DELAY_MS = 1_000;
/** A drop this soon after a reconnect counts as the second failure — no endless silent loop. */
const RECONNECT_STABLE_MS = 15_000;
/** How long `end_conversation` waits for the user's final transcript of the same turn. */
const END_TRANSCRIPT_WAIT_MS = 1_500;

function realtimeToolConfig(opts: UseS2sSessionOpts): { toolsJson?: string; key: string } {
  const conciergeOn = !!opts.onConciergeAction;
  const toolsJson = conciergeOn ? JSON.stringify(opts.realtimeTools ?? toRealtimeTools()) : undefined;
  return { toolsJson, key: JSON.stringify({ instructions: opts.instructions ?? "", toolsJson: toolsJson ?? "" }) };
}

/** Create once per hook instance: the pieces below are plain objects whose methods stay stable.
 *  The factories have no side effects, so a StrictMode double call only makes garbage. */
function useOnce<T>(create: () => T): T {
  const [value] = useState(create);
  return value;
}

export function useS2sSession(opts: UseS2sSessionOpts): S2sSessionHandle {
  const [session, setSession] = useState<S2sSession>(initialS2sSession);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const { health, healthView, healthRef, updateHealth } = useS2sHealth();
  // Tauri Voice Port (ADR-0053). Read through a ref so the stable callbacks below keep their deps.
  const port = useTauriVoicePort();
  const portRef = useRef(port);
  portRef.current = port;
  const lastUserFinalRef = useRef<{ turn: number; text: string } | null>(null);
  const [micMuted, setMicMutedState] = useState(false);
  const [ending, setEnding] = useState(false);
  const endChimeRef = useRef<ChimePlayer | null>(null);
  const micMutedRef = useRef(false);
  const setMicMuted = useCallback((muted: boolean) => {
    micMutedRef.current = muted;
    setMicMutedState(muted);
  }, []);

  const sessionIdRef = useRef<string | null>(null);
  const sessionRef = useRef<S2sSession>(session);
  const playerRef = useRef<Pcm16StreamPlayer | null>(null);
  const playbackRef = useRef<S2sPlayback | null>(null);
  // Synchronous "a start is in flight" latch. `sessionIdRef` is only set AFTER the awaited
  // `s2sStreamStart`, so it can't guard against a second `start()` (double click / StrictMode)
  // landing during that await — which would open a second AudioContext + Rust session (P0-3).
  const startingRef = useRef(false);
  // Monotonic connection generation: bumped on every start and teardown so a socket that resolves
  // after the user already ended the connecting session is closed immediately, not retained as a
  // hidden/zombie `sessionIdRef` that blocks future starts.
  const startGenRef = useRef(0);
  const latencyTrackerRef = useRef(createS2sLatencyTracker(recordS2sVoiceLatencyDiagnostic));
  const toolCallRuntimeRef = useRef<S2sToolCallRuntime | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const sessionConfigRef = useRef<string | null>(null);
  const applyRef = useRef<(event: S2sEvent) => void>(() => {});
  const reconnectRef = useRef<() => Promise<void>>(async () => {});
  const lastReconnectAtRef = useRef<number | null>(null);
  const autoEndRuntimeRef = useRef<S2sAutoEndRuntime | null>(null);
  const refs = { portRef, optsRef, sessionIdRef, sessionRef, playerRef, playbackRef, healthRef, autoEndRuntimeRef };

  if (!autoEndRuntimeRef.current) {
    autoEndRuntimeRef.current = createS2sAutoEndRuntime({
      getPhase: () => sessionRef.current.phase,
      getAgentSpeaking: () => !!playerRef.current?.active || sessionRef.current.phase === "agent",
      hasPendingClarification: () => !!optsRef.current.hasPendingClarification,
      getPolicy: () => optsRef.current.autoEndPolicy,
      onEnd: (reason, message) => {
        // A soft cue that Live Voice closed by itself; the End button needs none.
        endChimeRef.current ??= createChimePlayer({ batchMs: 0, playNative: async (id) => portRef.current.playAgentDoneSound(id) });
        endChimeRef.current.play(LIVE_VOICE_END_SOUND_SRC);
        optsRef.current.onAutoEnd?.(reason, message);
        applyRef.current({ type: "close" });
      },
    });
  }

  const markActivity = useCallback(() => {
    autoEndRuntimeRef.current?.markActivity();
  }, []);

  const responseGate: S2sResponseGate = useOnce(() => createS2sResponseGate(refs));
  const nativeDiagnostics: S2sNativeDiagnostics = useOnce(() => createS2sNativeDiagnostics({ portRef, updateHealth }));
  const agentAudio: S2sAgentAudio = useOnce(() =>
    createS2sAgentAudio({ ...refs, setAgentSpeaking, flushSay: () => responseGate.flush() }),
  );
  const mic: S2sMicCapture = useOnce(() =>
    createS2sMicCapture({ ...refs, micMutedRef, agentAudio, updateHealth, onError: (message) => applyRef.current({ type: "error", message }) }),
  );

  if (!toolCallRuntimeRef.current) {
    toolCallRuntimeRef.current = createS2sToolCallRuntime({
      getSessionId: () => sessionIdRef.current,
      getPhase: () => sessionRef.current.phase,
      getTurn: () => sessionRef.current.turn,
      getHandler: () => optsRef.current.onConciergeAction,
      updateHealth,
      markTurnSettled: () => autoEndRuntimeRef.current?.markTurnSettled(),
      requestGracefulEnd: (reason, farewell) => {
        autoEndRuntimeRef.current?.requestGracefulEnd(reason, farewell);
        if (autoEndRuntimeRef.current?.hasPendingGracefulEnd()) setEnding(true);
      },
      checkEnd: async () => {
        // The tool call can beat the user's final transcript; give this turn's words a moment to land.
        const turn = sessionRef.current.turn;
        for (let waited = 0; lastUserFinalRef.current?.turn !== turn && waited < END_TRANSCRIPT_WAIT_MS; waited += 100) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const last = lastUserFinalRef.current;
        return s2sEndRefusal(last?.turn === turn ? last.text : null, healthRef.current.tools === "running");
      },
      latencyTracker: latencyTrackerRef.current,
      sendToolResult: (sessionId, callId, output, continueResponse) => {
        if (continueResponse) responseGate.setOpen(true);
        return portRef.current.s2s.toolResult(sessionId, callId, output, continueResponse);
      },
    });
  }

  /** Apply a reducer event and carry out the effects it produces. */
  const apply = useCallback((event: S2sEvent) => {
    const { session: next, effects } = reduceS2sSession(sessionRef.current, event);
    sessionRef.current = next;
    setSession(next);
    for (const effect of effects) {
      switch (effect.type) {
        case "startCapture":
          void mic.start();
          break;
        case "stopCapture":
          mic.stop();
          break;
        case "interruptPlayback":
          agentAudio.cut(Date.now(), true, true);
          break;
        case "teardown":
          teardown();
          break;
        case "reconnect":
          void reconnectRef.current();
          break;
        case "connect":
          // handled by start() opening the socket
          break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  applyRef.current = apply;

  /** One event from the CURRENT realtime socket. {@link openSocket} drops events from older sockets. */
  const handleStreamEvent = useOnce(() =>
    createS2sStreamEventHandler({
      ...refs,
      latencyTrackerRef,
      toolCallRuntimeRef,
      lastUserFinalRef,
      agentAudio,
      responseGate,
      updateHealth,
      markActivity,
      setEnding,
      apply: (event) => applyRef.current(event),
    }),
  );

  /** Forget everything tied to the dropped socket: its id, its half-played reply, its tool calls. */
  const resetSocketState = useCallback(() => {
    nativeDiagnostics.reset();
    sessionIdRef.current = null;
    agentAudio.reset();
    latencyTrackerRef.current.reset();
    toolCallRuntimeRef.current?.reset();
  }, [agentAudio, nativeDiagnostics]);

  const teardown = useCallback(() => {
    startGenRef.current++; // invalidate any in-flight realtime connect
    autoEndRuntimeRef.current?.stopSession();
    const preserveErrorHealth = sessionRef.current.phase === "error";
    const sid = sessionIdRef.current;
    if (sid) warnOnReject(portRef.current.s2s.close(sid), "close");
    // A new session gets a fresh player, so the played-sample baseline from the old one is meaningless.
    resetSocketState();
    mic.stop();
    playbackRef.current?.setMuted(false);
    setMicMuted(false); // every new session starts with the mic open
    setEnding(false);
    lastUserFinalRef.current = null;
    playbackRef.current?.dispose();
    playbackRef.current = null;
    playerRef.current = null;
    setAgentSpeaking(false);
    updateHealth(preserveErrorHealth ? { socket: "error" } : { socket: "closed", mic: "idle", playback: "idle", tools: "idle" }, true);
  }, [mic, resetSocketState, setMicMuted, updateHealth]);

  // Unmount cleanup (P0-1): if the command bar unmounts mid-session (navigation, StrictMode), tear
  // the whole session down — otherwise the WebSocket, mic AudioContext, capture worklet and any
  // in-flight reply audio leak and the mic indicator stays lit. A ref keeps this a run-once effect
  // that always calls the LATEST teardown.
  const teardownRef = useRef(teardown);
  teardownRef.current = teardown;
  useEffect(() => () => teardownRef.current(), []);

  /** Open a realtime socket for connection generation `gen`. Its events are ignored once a newer
   *  connection (reconnect) or a teardown bumped the generation, so a dead socket can never act. */
  const openSocket = useCallback((gen: number) => {
    const { toolsJson, key: configKey } = realtimeToolConfig(optsRef.current);
    sessionConfigRef.current = configKey;
    return portRef.current.s2s.start(
      optsRef.current.providerId,
      (ev) => {
        if (startGenRef.current !== gen) return;
        handleStreamEvent(ev);
      },
      optsRef.current.instructions,
      toolsJson,
    );
  }, [handleStreamEvent]);

  /** Send the current instructions and tools when they differ BY VALUE from what the socket has. */
  const refreshContext = useCallback(() => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    const currentOpts = optsRef.current;
    const { toolsJson, key } = realtimeToolConfig(currentOpts);
    if (sessionConfigRef.current === key) return;
    sessionConfigRef.current = key;
    void portRef.current.s2s.update(sid, currentOpts.instructions, toolsJson).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.warn("[s2s] failed to refresh realtime session context:", message);
      // A failed refresh leaves the session running with a STALE tool/instructions list — the model
      // may still confidently attempt a tool it no longer has, or lack one it should now have. That
      // must be visible the same way any other tool failure is, not just a console line no one reads.
      updateHealth({ tools: "error", lastIssue: message }, true);
    });
  }, [updateHealth]);

  // One silent reconnect after an unexpected drop (the reducer allows one per drop). The mic is
  // already closed; nothing captured during the gap is sent. Same instructions and tools as before.
  // A drop soon after a reconnect is the second failure. Tool calls still running and the half-played
  // reply are dropped; the new socket starts with an empty conversation.
  const reconnect = useCallback(async () => {
    const gen = ++startGenRef.current; // the dropped socket's late events are ignored from here on
    const dropped = sessionIdRef.current;
    resetSocketState();
    if (dropped) warnOnReject(portRef.current.s2s.close(dropped), "close");
    playerRef.current?.interrupt();
    playbackRef.current?.setMuted(false);
    setAgentSpeaking(false);
    const lastReconnectAt = lastReconnectAtRef.current;
    if (lastReconnectAt !== null && Date.now() - lastReconnectAt < RECONNECT_STABLE_MS) {
      const message = "the connection dropped again right after reconnecting.";
      updateHealth({ socket: "error", lastIssue: message }, true);
      applyRef.current({ type: "drop", message });
      return;
    }
    updateHealth({ socket: "connecting", mic: "idle", tools: "idle", lastIssue: "Connection dropped — reconnecting." }, true);
    const delayMs = optsRef.current.reconnectDelayMs ?? RECONNECT_DELAY_MS;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (startGenRef.current !== gen || sessionRef.current.phase !== "reconnecting") return;
    }
    let sid: string;
    try {
      sid = await openSocket(gen);
    } catch (err) {
      if (startGenRef.current !== gen) return;
      const message = err instanceof Error ? err.message : String(err);
      updateHealth({ socket: "error", lastIssue: message }, true);
      applyRef.current({ type: "drop", message });
      return;
    }
    if (startGenRef.current !== gen || sessionRef.current.phase !== "reconnecting") {
      warnOnReject(portRef.current.s2s.close(sid), "close");
      return;
    }
    sessionIdRef.current = sid;
    responseGate.setOpen(false);
    lastReconnectAtRef.current = Date.now();
    nativeDiagnostics.start(sid);
    markActivity();
    updateHealth({ socket: "connected", mic: "starting", lastIssue: undefined }, true);
    applyRef.current({ type: "ready" });
    refreshContext(); // the context may have changed while there was no socket
  }, [markActivity, nativeDiagnostics, openSocket, refreshContext, resetSocketState, responseGate, updateHealth]);
  reconnectRef.current = reconnect;

  const start = useCallback(async () => {
    if (!portRef.current.isDesktop() || sessionIdRef.current || startingRef.current) return;
    startingRef.current = true; // latch BEFORE any await so a concurrent start() is rejected (P0-3)
    const startGen = ++startGenRef.current;
    try {
      // A prior session may have ended in a terminal (inert) phase — closed/error. Reset to idle first
      // so open→ready transitions are honoured again; otherwise a retry click does nothing.
      if (sessionRef.current.phase === "closed" || sessionRef.current.phase === "error") {
        sessionRef.current = initialS2sSession();
        setSession(sessionRef.current);
      }
      autoEndRuntimeRef.current?.startSession();
      lastReconnectAtRef.current = null;
      latencyTrackerRef.current.reset();
      toolCallRuntimeRef.current?.reset();

      // Gapless Web Audio scheduling → MediaStream → HTMLMediaElement, never AudioContext.destination,
      // which macOS WKWebView silently drops (see s2s-playback.ts).
      const playback = createS2sPlayback(S2S_SAMPLE_RATE, (msg) => void portRef.current.debugLog(msg), {
        onDrained: () => agentAudio.onDrained(),
      });
      playbackRef.current = playback;
      const player = playback.player;
      playerRef.current = player;
      updateHealth({ ...INITIAL_HEALTH, socket: "connecting", playback: "ready", lastIssue: undefined, lastTool: undefined }, true);

      apply({ type: "open" });

      const sid = await openSocket(startGen);
      if (startGenRef.current !== startGen || sessionRef.current.phase === "closed" || sessionRef.current.phase === "error") {
        warnOnReject(portRef.current.s2s.close(sid), "close");
        return;
      }
      sessionIdRef.current = sid;
      responseGate.setOpen(false);
      nativeDiagnostics.start(sid);
      autoEndRuntimeRef.current?.startPolling();
      updateHealth({ socket: "connected", mic: "starting" }, true);
      apply({ type: "ready" });
    } catch (err) {
      // Surface playback/connect failures (bad key, no realtime access, blocked audio output) as a
      // visible error state instead of a spinner that hangs forever. If the user already stopped the
      // connecting session, do not resurrect the closed UI with a stale error.
      if (startGenRef.current === startGen && sessionRef.current.phase !== "closed") {
        const message = err instanceof Error ? err.message : String(err);
        console.error("[s2s] session failed to start:", message);
        updateHealth({ socket: "error", playback: playbackRef.current ? "ready" : "error", lastIssue: message }, true);
        apply({ type: "error", message });
      }
    } finally {
      startingRef.current = false; // release the start latch on both success and failure
    }
  }, [agentAudio, apply, nativeDiagnostics, openSocket, responseGate, updateHealth]);

  // Context refresh. Dragging or selecting nodes re-renders the caller many times a second; only a
  // change BY VALUE of the instructions or tool list, still there after a quiet moment, is sent.
  useEffect(() => {
    if (!sessionIdRef.current) return;
    const timer = setTimeout(refreshContext, CONTEXT_UPDATE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [opts.instructions, opts.onConciergeAction, opts.realtimeTools, refreshContext]);

  // A queued `say` goes once nobody is talking: re-check whenever the floor may have freed up.
  useEffect(() => responseGate.flush(), [session.phase, agentSpeaking, health.tools, responseGate]);

  const stop = useCallback(() => apply({ type: "close" }), [apply]);
  const interrupt = useCallback(() => apply({ type: "bargeIn" }), [apply]);
  const say = responseGate.say;

  return { session, agentSpeaking, health: healthView, start, stop, interrupt, micMuted, setMicMuted, ending, say };
}
