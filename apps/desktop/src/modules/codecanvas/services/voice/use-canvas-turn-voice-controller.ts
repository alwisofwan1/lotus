"use client";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLatestRef } from "../../hooks/useLatestRef";
import type { Node } from "@xyflow/react";
import { useSpeechToText } from "@/modules/voice-core/use-speech-to-text";
import { useCanvasHotkeys } from "../../hooks/useCanvasHotkeys";
import { useVoiceHotkeyHandlers } from "@/modules/voice-core/voice-hotkey-context";
import { useLotusSettings } from "@/modules/lotus-settings/lotus-settings-context";
import { buildCanvasVoiceContextFromNodes } from "./canvas-voice-node-context";
import { agentStatusRegistry } from "../agent-status-registry";
import type { VoiceMode } from "./voice-mode";
import type { SttCaptureMode, SttDecoderContext } from "./stt-hint";
import type { CommandBarLiveVoice } from "./use-command-bar-live-voice";
import type { SpeechGate } from "@/modules/voice-core/speech-gate";
import type { CanvasNlSubmitOptions } from "./use-canvas-nl-command-controller";
import type { VoiceLiveTools, VoiceTurnTarget } from "@/modules/voice-core/voice-adapter";
import type { VoiceHotkeyPressInfo } from "@/modules/voice-core/voice-hotkeys";
import type {
  CanvasVoiceAdapter,
  DictationDispatchOptions,
  DictationDispatchResult,
} from "./canvas-voice-adapter";
import { createVoiceTurnId } from "./voice-turn-diagnostics";
import { usePushToTalkSession } from "@/modules/voice-core/use-push-to-talk-session";
import type { PushToTalkHandlers, PushToTalkPhase, PushToTalkTurn } from "@/modules/voice-core/push-to-talk-session";
import { waitForClassicVoiceStage } from "./classic-voice-stage-deadline";
import { createTurnClock, type TurnClock } from "./voice-turn-clock";
import { useCanvasHeldPrompt, type CanvasHeldPrompt, type CanvasHeldPromptOutcome } from "./use-canvas-held-prompt";
import { useCanvasVoiceCapture, type CanvasCaptureRoute } from "./use-canvas-voice-capture";
import { useCanvasTurnAdapter } from "./use-canvas-turn-adapter";
import { deliverCanvasVoiceTurn } from "./canvas-voice-turn-delivery";
import { useCanvasVoiceTurnKeys } from "./use-canvas-voice-turn-keys";

export type { CanvasCaptureRoute } from "./use-canvas-voice-capture";

/**
 * Push-to-Talk and typed turns on the canvas command bar: opens and finishes the mic through the
 * Push-to-Talk session, hands each turn to delivery, and wires the mic button, hotkeys and the
 * Live Voice toggle. Composes the adapter + kept-for (`use-canvas-turn-adapter`), the mic-open
 * snapshot (`use-canvas-voice-capture`), spoken-turn delivery and diagnostics
 * (`canvas-voice-turn-delivery`, `voice-delivery-milestones`) and the window keys
 * (`use-canvas-voice-turn-keys`).
 */

const MAX_RECORDING_MS = 30_000;
export const CLASSIC_STT_FINALIZATION_TIMEOUT_MS = 8_000;

type Trace = { text: string; tone: "ok" | "error" };

type SpeechToTextHandle = ReturnType<typeof useSpeechToText>;

export interface CanvasTurnVoiceControllerOptions {
  nodes: Node[];
  busy: boolean;
  live: CommandBarLiveVoice;
  speechGate: SpeechGate;
  setTrace: (trace: Trace) => void;
  /** What the bar holds right now. */
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  focusInput: () => void;
  hasCommandVerb: (query: string) => boolean;
  /** Automatic dictation cleanup (Voice › Advanced). Fails open to the text it was given. */
  cleanUpDictation?: (text: string, signal?: AbortSignal) => Promise<string>;
  submitQuery: (query: string, options?: CanvasNlSubmitOptions) => Promise<boolean>;
  dispatchDictation: (
    agentId: string,
    agentName: string,
    text: string,
    opts: DictationDispatchOptions,
  ) => Promise<DictationDispatchResult>;
  /** Raw input for an agent's prompt: where a Held Prompt is placed, sent and cleared. */
  writeAgentPrompt?: (agentId: string, data: string) => boolean;
  /** Inserts literal text into a focused plain Terminal node without submitting it. */
  insertTerminalDictation?: (nodeId: string, text: string) => boolean;
  /** Submits literal text to a focused plain Terminal. Resolves true once its receipt says written. */
  submitTerminal?: (
    nodeId: string,
    nodeName: string,
    text: string,
    options?: { signal?: AbortSignal },
  ) => Promise<boolean | void> | boolean | void;
  /** Rewrites a note selection. Resolves true when the note changed. */
  runTransform: (nodeId: string, instruction: string, selection: string, signal?: AbortSignal) => Promise<boolean | void>;
  /** Live Voice tools, exposed on the adapter. */
  liveTools?: VoiceLiveTools;
  getDecoderContext: (mode: SttCaptureMode) => SttDecoderContext;
  onSpectrum: (bands: number[]) => void;
}


export interface CanvasTurnVoiceController {
  /** The Canvas Voice Adapter every typed and spoken turn is delivered through. */
  adapter: CanvasVoiceAdapter;
  stt: SpeechToTextHandle;
  /** Where the spoken turn is: what the bar's voice slot and listening row draw. A typed Enter runs
   *  through the same session, but its delivery is not a voice phase and reads idle here. */
  phase: PushToTalkPhase;
  /** This turn began with the Push-to-Talk key held down: letting go finishes it. Otherwise tapped. */
  held: boolean;
  /** A spoken message waiting, unsent, in an Agent Node's prompt. */
  heldPrompt: CanvasHeldPrompt | null;
  /** The open capture's mic-open snapshot: the bar reads its Composer Target from this rather than
   *  from focus now, since the turn goes where focus was when the mic opened. Null with no capture. */
  captureRoute: CanvasCaptureRoute | null;
  /** The node text kept in the bar was spoken to: typed Enter sends it there, whatever has focus. */
  keptFor: VoiceTurnTarget | null;
  beginVoice: (forced?: VoiceMode) => Promise<void>;
  cancelRecording: () => void;
  /** A Push-to-Talk turn is open (mic, transcription, or a delivery still running): Escape cancels it. */
  turnLive: boolean;
  /** The open turn is still on the voice side (mic or transcription), not a delivery. */
  voiceOpen: boolean;
  /** Typed Enter through the session's in-flight guard. False = refused (a turn is in flight). */
  submitTyped: (text: string) => boolean;
  /** A typed Enter's write to an agent or terminal is still settling. */
  typedSending: boolean;
  /** Enter in the empty bar: send the Held Prompt. */
  sendHeldPrompt: () => CanvasHeldPromptOutcome;
  /** Escape in the bar: clear the Held Prompt from the agent's prompt. */
  clearHeldPrompt: () => CanvasHeldPromptOutcome;
  onMic: () => void;
  /** The Live Voice button and ⌘⇧U: start Canvas Live Voice, or end the running session. */
  toggleLive: () => void;
}

/** Turn a getUserMedia/provider failure into an actionable message for the command bar. */
export function describeMicError(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err;
  const name = typeof err === "object" && err !== null && "name" in err ? String((err as { name: unknown }).name) : "";
  const message = typeof err === "object" && err !== null && "message" in err ? String((err as { message: unknown }).message) : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone permission denied — allow it in System Settings → Privacy & Security → Microphone, then reopen Lotus.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found.";
    case "NotReadableError":
    case "AbortError":
      return "The microphone is busy in another app.";
    case "TypeError":
      return "Microphone capture isn't available in this window.";
    default:
      return message || "Microphone unavailable.";
  }
}

export function useCanvasTurnVoiceController({
  nodes,
  busy,
  live,
  speechGate,
  setTrace,
  text,
  setText,
  focusInput,
  hasCommandVerb,
  cleanUpDictation,
  submitQuery,
  dispatchDictation,
  writeAgentPrompt,
  insertTerminalDictation,
  submitTerminal,
  runTransform,
  liveTools,
  getDecoderContext,
  onSpectrum,
}: CanvasTurnVoiceControllerOptions): CanvasTurnVoiceController {
  const recordTimerRef = useRef<number | null>(null);
  /** The capture mode a `beginVoice(forced)` asked for, read when the session opens the mic. */
  const pendingForcedModeRef = useRef<VoiceMode | null>(null);
  /** Stop-to-delivery timing of the turn being finished; created when the mic stops. */
  const turnClockRef = useRef<TurnClock | null>(null);
  const heldPrompt = useCanvasHeldPrompt({ nodes, writeAgentPrompt });
  const { adapter, keptFor, keptForRef, keepFor } = useCanvasTurnAdapter({
    nodes,
    text,
    setText,
    focusInput,
    setTrace,
    speechGate,
    heldPrompt,
    hasCommandVerb,
    submitQuery,
    dispatchDictation,
    insertTerminalDictation,
    submitTerminal,
    runTransform,
    liveTools,
  });
  /** How this turn stops, for the listening row: held = let go of the key; otherwise press again. */
  const [held, setHeld] = useState(false);
  /** The turn in flight came from typed Enter, not the mic. */
  const [typedTurn, setTypedTurn] = useState(false);
  const capture = useCanvasVoiceCapture(onSpectrum);
  const { captureRoute, clear: clearCapture } = capture;
  const stt = useSpeechToText({ onError: (msg) => setTrace({ text: msg, tone: "error" }), onSpectrum: capture.handleSpectrum });
  // `stt` and `live` are new objects each render: callbacks and window listeners read them through refs.
  const sttRef = useLatestRef(stt);
  const liveRef = useLatestRef(live);
  const { openSettings } = useLotusSettings();

  const clearRecordTimer = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }, []);

  // The session opens the mic for a new turn. Resolves false when it did not open (no provider, or
  // the turn was superseded meanwhile); throws a mic error the session reports via describeMicError.
  const startMic = async (turn: PushToTalkTurn): Promise<boolean> => {
    const captureMode = pendingForcedModeRef.current;
    pendingForcedModeRef.current = null;
    setTypedTurn(false);
    const captureVoiceContext = buildCanvasVoiceContextFromNodes(nodes, agentStatusRegistry.list());
    capture.begin(captureVoiceContext, captureMode);
    const focus = captureVoiceContext.focus;
    try {
      if (live.active) live.stop();
      speechGate.interrupt();
      const decoderMode: SttCaptureMode = captureMode ?? (focus?.selectedText ? "transform" : "auto");
      const started = await stt.start(getDecoderContext(decoderMode));
      if (!turn.isCurrent()) {
        stt.cancel();
        return false;
      }
      if (!started) {
        clearCapture();
        return false;
      }
      // Where the words go is the Composer Target's to say; this line only says the mic is open.
      setTrace({ text: "Listening… Esc to cancel.", tone: "ok" });
      recordTimerRef.current = window.setTimeout(() => ptt.release(), MAX_RECORDING_MS);
      return true;
    } catch (err) {
      if (turn.isCurrent()) {
        clearCapture();
        console.warn("[voice] mic start failed:", err);
      }
      throw err;
    }
  };

  // The session stops the mic: finalize STT, bounded so a wedged provider cannot hold the turn.
  const finishMic = async (turn: PushToTalkTurn): Promise<string> => {
    clearRecordTimer();
    turnClockRef.current = createTurnClock(createVoiceTurnId());
    setTrace({ text: stt.interim.trim() ? `Transcribing “${stt.interim.trim()}”…` : "Transcribing…", tone: "ok" });
    try {
      return await waitForClassicVoiceStage(stt.stop(), {
        stage: "STT finalization",
        timeoutMs: CLASSIC_STT_FINALIZATION_TIMEOUT_MS,
        signal: turn.signal,
      });
    } catch (err) {
      if (turn.isCurrent()) {
        stt.cancel();
        clearCapture();
      }
      throw err;
    }
  };

  const handlers: PushToTalkHandlers = {
    startMic,
    finishMic,
    cancelMic: () => stt.cancel(),
    deliver: async (text, turn, source) => {
      if (source === "typed") {
        const target = keptForRef.current ?? undefined;
        keepFor(null);
        await adapter.deliver(text, { source: "typed", signal: turn.signal, target });
      } else {
        // The session hands over a non-empty transcript: guard capture quality and language, then route.
        const clock = turnClockRef.current ?? createTurnClock(createVoiceTurnId());
        turnClockRef.current = null;
        await deliverCanvasVoiceTurn(text, turn, clock, {
          adapter,
          capture,
          getTurnMetadata: () => stt.getLastTurnMetadata?.(),
          nodes,
          setText,
          focusInput,
          setTrace,
          cleanUpDictation,
        });
      }
    },
    report: (kind, message) => {
      clearRecordTimer();
      clearCapture();
      if (kind === "cancelled") setTrace({ text: "Voice input cancelled.", tone: "error" });
      else if (kind === "ignored") setTrace({ text: "Didn't catch that — try again.", tone: "error" });
      else setTrace({ text: message ?? "Voice input failed.", tone: "error" });
    },
    describeError: (err, stage) => (stage === "mic" ? describeMicError(err) : undefined),
  };
  const ptt = usePushToTalkSession(handlers);

  const cancelRecording = useCallback(() => {
    clearRecordTimer();
    if (ptt.getPhase() !== "idle") {
      ptt.cancel(); // closes the mic, aborts the turn (its late result never applies), reports "cancelled"
      return;
    }
    clearCapture();
    sttRef.current.cancel();
    setTrace({ text: "Voice input cancelled.", tone: "error" });
  }, [clearCapture, clearRecordTimer, ptt, setTrace, sttRef]);

  // Mic button / hotkey. The session decides: open the mic, stop and transcribe, or supersede a turn
  // that is still transcribing or delivering (its late result never applies).
  const beginVoice = useCallback(
    async (forced?: VoiceMode) => {
      if (busy || sttRef.current.starting) return;
      const recording = ptt.getPhase() === "recording";
      if (!recording && !sttRef.current.available) {
        setTrace({ text: "Voice input needs a provider — enable one in Settings → Voice.", tone: "error" });
        openSettings({ from: "dictate" }); // land on setup, not just a hint about where it is
        return;
      }
      if (!recording) pendingForcedModeRef.current = forced ?? null;
      ptt.press();
      await ptt.settled();
    },
    [busy, openSettings, ptt, setTrace, sttRef],
  );

  const submitTyped = useCallback((text: string) => {
    const accepted = ptt.submit(text);
    if (accepted) setTypedTurn(true);
    return accepted;
  }, [ptt]);

  // A click on the mic is a tap: the turn stops with another press, not a release.
  const onMic = useCallback(() => {
    if (ptt.getPhase() === "idle") setHeld(false);
    void beginVoice();
  }, [beginVoice, ptt]);
  // Only a press that opens the mic says how its turn stops; one that stops a turn says nothing.
  const keyPress = useCallback(
    (press?: VoiceHotkeyPressInfo) => {
      const phase = ptt.getPhase();
      if (phase !== "starting" && phase !== "recording") setHeld(Boolean(press?.holding));
      void beginVoice();
    },
    [beginVoice, ptt],
  );
  const release = useCallback(() => {
    setHeld(false);
    ptt.release();
  }, [ptt]);
  const tapped = useCallback(() => setHeld(false), []);

  useCanvasHotkeys({
    "voice-command": () => void beginVoice("command"),
    "voice-dictate": () => void beginVoice("dictate"),
  });

  // The app-level keys (Voice Core). Canvas has both actions; the chords live in the app voice store.
  const toggleLive = useCallback(() => {
    const live = liveRef.current, stt = sttRef.current;
    if (!live.available) {
      setTrace({ text: "Live Voice needs a provider — enable one in Settings → Voice.", tone: "error" });
      openSettings({ from: "dictate" });
    } else if (live.active) live.stop();
    else {
      if (stt.recording || stt.starting || stt.transcribing) cancelRecording();
      void live.start();
    }
  }, [cancelRecording, liveRef, openSettings, setTrace, sttRef]);
  useVoiceHotkeyHandlers({ pushToTalk: keyPress, pushToTalkRelease: release, pushToTalkTap: tapped, liveVoice: toggleLive });

  useEffect(() => {
    if (!stt.recording) clearRecordTimer();
    return () => clearRecordTimer();
  }, [clearRecordTimer, stt.recording]);

  // A Push-to-Talk turn is live from mic open until its delivery settles. Escape cancels it.
  const turnLive = ptt.phase !== "idle" || stt.recording || stt.starting;
  const capturing = ptt.phase === "starting" || ptt.phase === "recording" || ptt.phase === "transcribing";
  const capturingNow = capturing || stt.recording || stt.starting;
  // A typed Enter's delivery is not a voice phase: the bar's listening row stays out of it.
  const voicePhase: PushToTalkPhase = typedTurn && ptt.phase === "delivering" ? "idle" : ptt.phase;
  const recordingNow = ptt.phase === "recording";
  const { markSendNow } = capture;
  const sendNow = useCallback(() => {
    markSendNow();
    void beginVoice();
  }, [beginVoice, markSendNow]);
  useCanvasVoiceTurnKeys({ capturingNow, recordingNow, turnLive, sendNow, cancelRecording, liveRef });

  return {
    adapter,
    stt,
    phase: voicePhase,
    held,
    heldPrompt: heldPrompt.held,
    captureRoute,
    // Read through the text, like the ref: an emptied bar keeps nothing.
    keptFor: text.trim() ? keptFor : null,
    beginVoice,
    cancelRecording,
    submitTyped,
    typedSending: typedTurn && ptt.phase === "delivering",
    turnLive,
    voiceOpen: capturingNow,
    sendHeldPrompt: heldPrompt.send,
    clearHeldPrompt: heldPrompt.clear,
    onMic,
    toggleLive,
  };
}
