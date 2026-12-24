// The steps of an agent in a browser, cut into runs: what it did for one message.

import type { AgentStep } from "@/lib/tauri/browser-agent-steps";
import type { TimelineRow } from "./timeline";

/** Steps that began from `from` on, and before `to` when there is one. */
export interface StepRun {
  from: number;
  to: number | null;
}

/** Where no message tells runs apart (a Code pane), this long a rest does. */
export const RUN_REST_MS = 120_000;

export const inRun = (steps: readonly AgentStep[], run: StepRun): AgentStep[] => steps.filter((step) => step.at >= run.from && (run.to === null || step.at < run.to));

export function lastRun(steps: readonly AgentStep[]): StepRun {
  let i = steps.length - 1;
  while (i > 0 && steps[i].at - (steps[i - 1].at + steps[i - 1].ms) < RUN_REST_MS) i--;
  return { from: steps[i]?.at ?? 0, to: null };
}

/** The run of each message, under the last row before the next one. */
export function runsUnderRows(rows: readonly TimelineRow[]): Map<string, StepRun> {
  const under = new Map<string, StepRun>();
  let from: number | null = null;
  rows.forEach((row, i) => {
    if (row.kind === "user") from = row.at ?? null;
    const next = rows[i + 1];
    if (from === null || (next && next.kind !== "user")) return;
    under.set(row.id, { from, to: next?.kind === "user" ? (next.at ?? null) : null });
  });
  return under;
}

/** The step the run ended on without success, counted from 1; 0 when it went on after a failure. */
export const stoppedAt = (steps: readonly AgentStep[]): number => (steps.at(-1)?.failed ? steps.length : 0);

export function took(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export const stepSays = (step: AgentStep): string => [step.verb, step.object].filter(Boolean).join(" ");

/** What "Ask … to fix it" puts in the message. */
export function fixAsk(step: AgentStep, n: number): string {
  const what = step.object ? `${step.verb.toLowerCase()} “${step.object}”` : step.verb.toLowerCase();
  return `Step ${n} in the browser failed: ${what}. ${step.failed} Please fix it.`;
}
