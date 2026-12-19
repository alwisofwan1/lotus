import type { VoiceTurnMilestone, VoiceTurnMilestoneName } from "./voice-turn-diagnostics";

/** Stop-to-delivery milestones of one spoken turn, in monotonic elapsed ms from mic stop. */
export interface TurnClock {
  turnId: string;
  startedAt: number;
  milestones: VoiceTurnMilestone[];
  mark: (name: VoiceTurnMilestoneName) => void;
  last: () => number;
}

export function createTurnClock(turnId: string): TurnClock {
  const startedAt = performance.now();
  const milestones: VoiceTurnMilestone[] = [];
  let lastMs = 0;
  const mark = (name: VoiceTurnMilestoneName) => {
    lastMs = Math.max(lastMs, Math.round(performance.now() - startedAt));
    milestones.push({ name, elapsedMs: lastMs });
  };
  mark("mic_stop");
  return { turnId, startedAt, milestones, mark, last: () => lastMs };
}
