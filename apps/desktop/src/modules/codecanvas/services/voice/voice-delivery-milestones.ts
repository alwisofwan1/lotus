import {
  recordVoiceTurnDiagnostic,
  updateVoiceTurnDiagnostic,
  type VoiceTurnDiagnosticInput,
} from "./voice-turn-diagnostics";
import type { TurnClock } from "./voice-turn-clock";
import type { CanvasVoiceDeliveryResult, DictationDeliveryState, DictationDispatchStage } from "./canvas-voice-adapter";

/**
 * Delivery milestones and the turn diagnostic of one routed spoken turn: the latency projection
 * (polish, agent first output), the dictation stage callbacks the adapter reports, and the final
 * record. Auto-sent dictation's milestones arrive late (the write, the agent's first output), so
 * they update the diagnostic after it was recorded.
 */

/** The turn diagnostic before its final transcript is known; `route` is filled in once routed. */
export type VoiceDeliveryDiagnostic = Omit<VoiceTurnDiagnosticInput, "finalTranscript" | "polishedTranscript" | "delivery"> & {
  latencyMs: { transcription: number; total: number };
};

export interface VoiceDeliveryMilestones {
  record: (finalTranscript: string, polishedTranscript?: string, delivery?: DictationDeliveryState) => void;
  dictation: {
    onStage: (stage: DictationDispatchStage) => void;
    onAgentFirstOutput: () => void;
    onAgentFirstOutputTimeout: () => void;
  };
  /** The auto-sent dictation settled: fill the milestones the stages did not report, then record. */
  finishAutoSend: (result: CanvasVoiceDeliveryResult, routedText: string) => void;
}

export function createVoiceDeliveryMilestones(
  clock: TurnClock,
  diagnostic: VoiceDeliveryDiagnostic,
  transcriptionMs: number,
): VoiceDeliveryMilestones {
  const { turnId, milestones } = clock;
  const markMilestone = clock.mark;

  const currentLatency = () => {
    const polishStartedAt = milestones.find((milestone) => milestone.name === "polish_started")?.elapsedMs;
    const polishFinishedAt = milestones.find((milestone) => milestone.name === "polish_finished")?.elapsedMs;
    const polishMs = polishStartedAt !== undefined && polishFinishedAt !== undefined
      ? Math.max(0, polishFinishedAt - polishStartedAt)
      : undefined;
    const enterWrittenAt = milestones.find((milestone) => milestone.name === "pty_enter_written")?.elapsedMs;
    const firstOutputAt = milestones.find((milestone) => milestone.name === "agent_first_output")?.elapsedMs;
    const agentFirstOutputMs = enterWrittenAt !== undefined && firstOutputAt !== undefined
      ? Math.max(0, firstOutputAt - enterWrittenAt)
      : undefined;
    return {
      ...diagnostic.latencyMs,
      ...(polishMs !== undefined ? { polish: polishMs } : {}),
      ...(agentFirstOutputMs !== undefined ? { agentFirstOutput: agentFirstOutputMs } : {}),
      total: Math.max(transcriptionMs, clock.last()),
    };
  };
  const record = (
    finalTranscript: string,
    polishedTranscript?: string,
    delivery?: DictationDeliveryState,
  ) => {
    recordVoiceTurnDiagnostic({
      ...diagnostic,
      ...(polishedTranscript ? { polishedTranscript } : {}),
      ...(delivery ? { delivery } : {}),
      finalTranscript,
      latencyMs: currentLatency(),
    });
  };

  // Auto-sent dictation: its milestones arrive as the write and the agent's first output land.
  let requested = false;
  let accepted = false;
  let enterWritten = false;
  let turnCompleted = false;
  let diagnosticRecorded = false;
  const syncAsyncMilestones = () => {
    if (!diagnosticRecorded) return;
    updateVoiceTurnDiagnostic(turnId, { latencyMs: currentLatency(), milestones });
  };
  const markEnterWritten = () => {
    if (enterWritten) return;
    enterWritten = true;
    markMilestone("pty_enter_written");
  };
  const completeAgentTurn = (firstOutput: boolean) => {
    if (turnCompleted) return;
    if (firstOutput) {
      markEnterWritten();
      markMilestone("agent_first_output");
    }
    markMilestone("turn_complete");
    turnCompleted = true;
    syncAsyncMilestones();
  };

  return {
    record,
    dictation: {
      onStage: (stage) => {
        if (stage === "requested" && !requested) {
          requested = true;
          markMilestone("delivery_requested");
        } else if ((stage === "accepted" || stage === "queued") && !accepted) {
          accepted = true;
          markMilestone("delivery_accepted");
        } else if (stage === "written") {
          markEnterWritten();
        }
      },
      onAgentFirstOutput: () => completeAgentTurn(true),
      onAgentFirstOutputTimeout: () => completeAgentTurn(false),
    },
    finishAutoSend: (result, routedText) => {
      if (!requested) markMilestone("delivery_requested");
      if (result.delivery !== "failed" && !accepted) markMilestone("delivery_accepted");
      if (result.delivery === "written") markEnterWritten();
      else completeAgentTurn(false);
      record(result.text, result.text === routedText ? undefined : result.text, result.delivery);
      diagnosticRecorded = true;
    },
  };
}
