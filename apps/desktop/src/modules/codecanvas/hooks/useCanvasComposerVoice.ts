"use client";
import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";
import { useLatestRef } from "./useLatestRef";
import type { Node } from "@xyflow/react";
import { createSpeechGate, type SpeechGate } from "@/modules/voice-core/speech-gate";
import { useLiveVoiceSession } from "@/modules/voice-core/use-live-voice-session";
import { useReportLiveVoiceActive } from "@/modules/voice-core/live-voice-status";
import type { CanvasCommand, CanvasCommandResult } from "../services/commands/canvas-command";
import type { CanvasCommandDeliveryEvent } from "../services/canvas-command-delivery";
import { useCanvasLiveVoiceController } from "../services/voice/use-canvas-live-voice-controller";
import { useCanvasTurnVoiceController } from "../services/voice/use-canvas-turn-voice-controller";
import { useCanvasVoiceRoutes } from "../services/voice/use-canvas-voice-routes";
import type { CanvasNlCommandController } from "../services/voice/use-canvas-nl-command-controller";
import { useVoiceAccuracySettings } from "./useVoiceAccuracySettings";
import type { NlAppNav } from "./useNlAppNav";
import type { NlBarTrace } from "./useNlBarStatus";

/**
 * Barge-in gate: when the user takes the floor (a new submit, or a mic capture opening), silence
 * in-flight TTS AND drop confirmations still composing (composeSpokenConfirmation can take
 * seconds — stopping the provider can't cancel text it hasn't been handed yet).
 */
export function useComposerSpeechGate(
  speak: ((text: string, opts?: { language?: string }) => void) | undefined,
  stopSpeaking: (() => void) | undefined,
): SpeechGate {
  return useMemo(
    () =>
      createSpeechGate({
        speak: (text, opts) => speak?.(text, opts),
        stop: () => stopSpeaking?.(),
      }),
    [speak, stopSpeaking],
  );
}

interface Options {
  nodes: Node[];
  cwd: string;
  callModel?: (prompt: string, schema?: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<string>;
  getModelCaller: CanvasNlCommandController["getModelCaller"];
  busy: boolean;
  submitQuery: CanvasNlCommandController["submitQuery"];
  speechGate: SpeechGate;
  appNav: NlAppNav;
  runCommand: (command: CanvasCommand) => CanvasCommandResult | void;
  onCommandDelivery?: (event: CanvasCommandDeliveryEvent) => void;
  setTrace: Dispatch<SetStateAction<NlBarTrace | null>>;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  focusInput: () => void;
  onSpectrum: (bands: number[]) => void;
}

/**
 * The command bar's voice: the dictation routes, the Live Voice controller, the Push-to-Talk turn
 * controller and the Live Voice session, wired together and returned as one memoised view model.
 * The Live Voice row's callbacks are stable, so a memoised row skips renders the bar does not need.
 */
export function useCanvasComposerVoice({
  nodes,
  cwd,
  callModel,
  getModelCaller,
  busy,
  submitQuery,
  speechGate,
  appNav,
  runCommand,
  onCommandDelivery,
  setTrace,
  text,
  setText,
  focusInput,
  onSpectrum,
}: Options) {
  const voiceAccuracy = useVoiceAccuracySettings();
  // Mode switching is hotkey-only and remappable in Canvas Settings → Hotkeys; the mic runs Auto.
  // No visible mode chip. Canvas Voice Context is still read per capture inside beginVoice.
  const {
    hasCommandVerb,
    buildDictationText,
    dispatchDictation,
    writeAgentPrompt,
    insertTerminalDictation,
    runTransform,
    submitTerminal,
    getDecoderContext,
  } = useCanvasVoiceRoutes({
    nodes,
    callModel,
    getModelCaller,
    voiceAccuracy,
    onCommandDelivery,
    setTrace,
    setText,
  });

  // Prompt polish for a live-voice dispatch: direct HTTP only. The cold `claude --print` fallback is
  // a multi-second spawn, and this call sits on the critical path of a spoken turn *behind* the
  // transcript grace-wait — stacking it there is how a polish step becomes a conversational stall.
  // The compose stage fails open to the user's own de-framed words, so refusing the fallback costs
  // polish and nothing else.
  // An injected `callModel` (tests, embedders) is used verbatim — it carries no transport semantics.
  const liveDispatchModel = useCallback(
    (prompt: string) =>
      callModel
        ? callModel(prompt)
        : getModelCaller().call(prompt, undefined, { allowCliFallback: false }),
    [callModel, getModelCaller],
  );
  const { live, strip, liveTools, voiceToolTrace, voiceDiagnosticsCopyState, copyVoiceDiagnostics } = useCanvasLiveVoiceController({
    nodes,
    cwd,
    projectName: appNav.activeProjectName,
    callModel: liveDispatchModel,
    projects: appNav.projectRefs,
    activeProjectId: appNav.activeProjectId,
    previousProjectId: appNav.previousProjectId,
    runCommand,
    runApp: appNav.runApp,
    onCommandDelivery,
    setTrace,
  });
  // Report the session state through the Live Voice status context, so the narration channel and the
  // Speaker Queue go quiet while the user is talking to Lotus directly (and stay out of the open mic).
  useReportLiveVoiceActive(live.active);
  const {
    stt,
    phase: turnPhase,
    held,
    heldPrompt,
    captureRoute,
    keptFor,
    cancelRecording,
    submitTyped,
    typedSending,
    turnLive,
    voiceOpen,
    sendHeldPrompt,
    clearHeldPrompt,
    onMic,
    toggleLive,
  } = useCanvasTurnVoiceController({
    nodes,
    busy,
    live,
    speechGate,
    setTrace,
    text,
    setText,
    focusInput,
    hasCommandVerb,
    cleanUpDictation: (dictated, signal) => buildDictationText(dictated, true, signal),
    submitQuery,
    dispatchDictation,
    writeAgentPrompt,
    insertTerminalDictation,
    submitTerminal,
    runTransform,
    liveTools,
    getDecoderContext,
    onSpectrum,
  });
  // Text typed before Live Voice started waits out the session and comes back on End; the summary
  // line is what is left of the session afterwards.
  const session = useLiveVoiceSession({
    active: live.active,
    phase: live.phase,
    actions: strip.actions,
    stash: { read: () => text, write: setText },
    // A spoken turn on its way. Typed ones say so in `submit` (their phase reads idle).
    sending: turnPhase === "delivering",
  });
  const { startedAt, summary, dismissSummary, noteSend } = session;
  const liveSession = useMemo(
    () => ({ startedAt, summary, dismissSummary, noteSend }),
    [startedAt, summary, dismissSummary, noteSend],
  );

  // Stable handlers for the Live Voice row: they read the session at call time, so the row's props
  // only change when what it shows does.
  const liveRef = useLatestRef(live);
  // End ALWAYS returns to the default bar (even from an error) — no dead-end. Retry only
  // re-opens on error; the previous single-button retry trapped the user on a failing provider.
  const endLive = useCallback(() => liveRef.current.stop(), [liveRef]);
  const retryLive = useCallback(() => void liveRef.current.start(), [liveRef]);
  const toggleLiveMic = useCallback(() => liveRef.current.setMicMuted(!liveRef.current.micMuted), [liveRef]);

  return useMemo(
    () => ({
      live,
      strip,
      voiceToolTrace,
      voiceDiagnosticsCopyState,
      copyVoiceDiagnostics,
      hasCommandVerb,
      buildDictationText,
      stt,
      turnPhase,
      held,
      heldPrompt,
      captureRoute,
      keptFor,
      cancelRecording,
      submitTyped,
      typedSending,
      turnLive,
      voiceOpen,
      sendHeldPrompt,
      clearHeldPrompt,
      onMic,
      toggleLive,
      liveSession,
      endLive,
      retryLive,
      toggleLiveMic,
    }),
    [
      live,
      strip,
      voiceToolTrace,
      voiceDiagnosticsCopyState,
      copyVoiceDiagnostics,
      hasCommandVerb,
      buildDictationText,
      stt,
      turnPhase,
      held,
      heldPrompt,
      captureRoute,
      keptFor,
      cancelRecording,
      submitTyped,
      typedSending,
      turnLive,
      voiceOpen,
      sendHeldPrompt,
      clearHeldPrompt,
      onMic,
      toggleLive,
      liveSession,
      endLive,
      retryLive,
      toggleLiveMic,
    ],
  );
}

export type CanvasComposerVoice = ReturnType<typeof useCanvasComposerVoice>;
