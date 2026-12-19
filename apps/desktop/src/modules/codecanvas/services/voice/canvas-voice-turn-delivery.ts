import type { Node } from "@xyflow/react";
import type { SpeechToTextTurnMetadata } from "@/modules/voice-core/use-speech-to-text";
import type { PushToTalkTurn } from "@/modules/voice-core/push-to-talk-session";
import type { VoiceOutcome } from "./voice-intent-router";
import { getVoiceInputSettings } from "../../hooks/useVoiceInputSettings";
import { getVoiceAccuracySettings } from "../../hooks/useVoiceAccuracySettings";
import { createLatencyTrace } from "../nl-latency";
import { buildCanvasVoiceContextFromNodes } from "./canvas-voice-node-context";
import { agentStatusRegistry } from "../agent-status-registry";
import type { CanvasVoiceAdapter } from "./canvas-voice-adapter";
import { applyVoiceReplacements } from "./voice-replacements";
import {
  recordVoiceTurnDiagnostic,
  type VoiceTurnDiagnosticInput,
  type VoiceTurnLatency,
  type VoiceTurnRoute,
} from "./voice-turn-diagnostics";
import { assessTranscriptLanguageIntegrity, languageMismatchMessage } from "./transcript-language-integrity";
import type { TurnClock } from "./voice-turn-clock";
import type { CanvasVoiceCapture } from "./use-canvas-voice-capture";
import { createVoiceDeliveryMilestones, type VoiceDeliveryDiagnostic } from "./voice-delivery-milestones";

/**
 * Delivers one finished spoken turn: guards capture quality and transcript language (a doubtful
 * transcript is kept in the bar for review, never sent), applies the word replacements, then routes
 * it through the Canvas Voice Adapter with the mic-open snapshot and records the turn diagnostic.
 */

const MIN_CAPTURE_SPECTRUM_FRAMES = 10;
const SPEECH_LIKE_SPECTRUM_LEVEL = 0.025;

type Trace = { text: string; tone: "ok" | "error" };

export interface CanvasVoiceTurnDeliveryDeps {
  adapter: CanvasVoiceAdapter;
  capture: CanvasVoiceCapture;
  getTurnMetadata: () => SpeechToTextTurnMetadata | null | undefined;
  nodes: Node[];
  setText: (text: string) => void;
  focusInput: () => void;
  setTrace: (trace: Trace) => void;
  cleanUpDictation?: (text: string, signal?: AbortSignal) => Promise<string>;
}

export async function deliverCanvasVoiceTurn(
  transcriptText: string,
  turn: PushToTalkTurn,
  clock: TurnClock,
  deps: CanvasVoiceTurnDeliveryDeps,
): Promise<void> {
  const { adapter, capture, getTurnMetadata, nodes, setText, focusInput, setTrace, cleanUpDictation } = deps;
  const voiceLat = createLatencyTrace();
  const { turnId, startedAt: transcriptionStartedAt, milestones } = clock;
  const markMilestone = clock.mark;
  let transcript = transcriptText;
  const transcriptionMs = Math.max(0, Math.round(performance.now() - transcriptionStartedAt));
  markMilestone("stt_final");
  voiceLat.mark("stt-final");
  const rawTranscript = transcript;
  const audioQuality = capture.takeAudioQuality();

  /** Keep a doubtful transcript in the bar for review instead of delivering it. */
  const holdForReview = (
    metadata: SpeechToTextTurnMetadata | null | undefined,
    extra: Partial<VoiceTurnDiagnosticInput>,
    latencyExtra: Partial<VoiceTurnLatency>,
    message: string,
  ) => {
    capture.dropRoute();
    markMilestone("held_for_review");
    markMilestone("turn_complete");
    recordVoiceTurnDiagnostic({
      turnId,
      provider: metadata?.provider ?? "unknown",
      model: metadata?.model,
      requestedLanguages: metadata?.requestedLanguages ?? [],
      detectedLanguages: metadata?.detectedLanguages ?? [],
      rawTranscript,
      replacementTranscript: rawTranscript,
      finalTranscript: rawTranscript.trim(),
      route: "insert",
      ...extra,
      latencyMs: {
        ...latencyExtra,
        transcription: transcriptionMs,
        total: Math.max(transcriptionMs, clock.last()),
      },
      milestones,
    });
    setText(rawTranscript.trim());
    focusInput();
    setTrace({ text: message, tone: "error" });
  };

  if (
    rawTranscript.trim()
    && audioQuality.frames >= MIN_CAPTURE_SPECTRUM_FRAMES
    && audioQuality.peak < SPEECH_LIKE_SPECTRUM_LEVEL
  ) {
    const captureMs = audioQuality.startedAt > 0
      ? Math.max(0, Math.round(transcriptionStartedAt - audioQuality.startedAt))
      : 0;
    holdForReview(
      getTurnMetadata(),
      { captureQuality: "low-speech", spectrumFrames: audioQuality.frames, peakSpectrumLevel: audioQuality.peak },
      { capture: captureMs },
      "Detected little or no speech — transcript kept for review and was not submitted.",
    );
    return;
  }
  const metadata = getTurnMetadata();
  const languageIntegrity = assessTranscriptLanguageIntegrity({
    text: rawTranscript,
    requestedLanguages: metadata?.requestedLanguages ?? [],
    detectedLanguages: metadata?.detectedLanguages ?? [],
  });
  if (languageIntegrity === "mismatch") {
    holdForReview(metadata, { languageIntegrity }, {}, languageMismatchMessage(metadata?.requestedLanguages ?? []));
    return;
  }
  transcript = applyVoiceReplacements(
    transcript,
    getVoiceAccuracySettings().replacements,
    "before-ai",
  );
  const snapshot = capture.take();
  const turnVoiceContext = snapshot.voiceContext
    ?? buildCanvasVoiceContextFromNodes(nodes, agentStatusRegistry.list());
  const diagnostic: VoiceDeliveryDiagnostic = {
    turnId,
    provider: metadata?.provider ?? "unknown",
    model: metadata?.model,
    requestedLanguages: metadata?.requestedLanguages ?? [],
    detectedLanguages: metadata?.detectedLanguages ?? [],
    rawTranscript,
    replacementTranscript: transcript,
    route: "empty" as VoiceTurnRoute,
    languageIntegrity,
    latencyMs: {
      transcription: transcriptionMs,
      total: Math.max(transcriptionMs, Math.round(performance.now() - transcriptionStartedAt)),
    },
    milestones,
  };
  const delivery = createVoiceDeliveryMilestones(clock, diagnostic, transcriptionMs);

  let routedOutcome: VoiceOutcome | null = null;
  const result = await adapter.deliver(transcript, {
    source: "voice",
    forced: snapshot.forcedMode ?? undefined,
    signal: turn.signal,
    voiceContext: turnVoiceContext,
    target: snapshot.target,
    ...(snapshot.sendNow ? { sendNow: snapshot.sendNow } : {}),
    rewriteDictation: (text, signal) => {
      const afterAi = (value: string) =>
        applyVoiceReplacements(value, getVoiceAccuracySettings().replacements, "after-ai");
      if (!cleanUpDictation || !getVoiceInputSettings().autoCleanup) return afterAi(text);
      markMilestone("polish_started");
      return cleanUpDictation(text, signal).then((cleaned) => {
        markMilestone("polish_finished");
        return afterAi(cleaned);
      });
    },
    onRouted: (outcome) => {
      routedOutcome = outcome;
      diagnostic.route = outcome.kind === "ignore"
        ? "empty"
        : outcome.kind === "terminal-insert"
          ? "insert"
          : outcome.kind as VoiceTurnRoute;
      voiceLat.mark(`route:${outcome.kind}`);
    },
    turn: {
      turnId,
      mark: markMilestone,
      record: delivery.record,
      dictation: delivery.dictation,
    },
  });
  const outcome = routedOutcome as VoiceOutcome | null;
  if (outcome?.kind === "dictate" && outcome.autoSend && turn.isCurrent()) {
    delivery.finishAutoSend(result, outcome.text);
  }
  console.info(voiceLat.summary());
}
