"use client";

// What the agent did in the browser, one quiet line under the reply that did it: its steps, the
// three sizes, before / after. The viewers they open are the browser's own (modules/browser).

import { useContext, useEffect, useMemo } from "react";

import type { AgentStep } from "@/lib/tauri/browser-agent-steps";
import { inRun, stepSays, stoppedAt, took, type StepRun } from "@/modules/browser/domain/agent-steps";
import { pagePath, seenChanges } from "@/modules/browser/domain/page-proof";
import { rowOfTime } from "@/modules/browser/domain/page-sizes";
import { agentSlot, chatOfSlot } from "@/modules/browser/domain/preview-tabs";
import { hideSteps, noteNewestRun, showSteps, useAgentSteps, useShownRun } from "@/modules/browser/store/agent-steps-store";
import { showProof, useProofs, useShownProof, type PageProof } from "@/modules/browser/store/page-proof-store";
import { showSizes, useShownSizes, useSizeChecks, type SizeCheck } from "@/modules/browser/store/page-sizes-store";
import type { TimelineRow } from "../../domain/timeline";
import { TurnActionsContext } from "../ChatTurnActions";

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

/** Which row each run goes under, for the runs that used the browser. */
export function useStepRows(slot: string | null, rows: readonly TimelineRow[]): ReadonlyMap<string, { run: StepRun; steps: AgentStep[] }> {
  const all = useAgentSteps(slot);
  const from = useMemo(() => rows.findLast((row) => row.kind === "user")?.at ?? null, [rows]);
  useEffect(() => {
    if (slot) noteNewestRun(slot, from);
  }, [slot, from]);
  return useMemo(() => {
    const under = new Map<string, { run: StepRun; steps: AgentStep[] }>();
    if (all.length === 0) return under;
    for (const [row, run] of runsUnderRows(rows)) {
      const steps = inRun(all, run);
      if (steps.length > 0) under.set(row, { run, steps });
    }
    return under;
  }, [all, rows]);
}

/** One quiet line under the reply. */
export function StepsRow({ slot, run, steps, live }: { slot: string; run: StepRun; steps: AgentStep[]; live: boolean }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownRun(slot)?.from === run.from;
  const stopped = stoppedAt(steps);
  const failed = steps.filter((step) => step.failed).length;
  const open = () => {
    actions?.preview?.(agentSlot(slot));
    showSteps(slot, run, live ? null : steps[stopped > 0 ? stopped - 1 : 0].id);
  };
  return (
    <div className="chat-row">
      <button type="button" className="as-row" aria-pressed={on} onClick={open}>
        <span>
          {live ? (
            <><b>Step {steps.length}</b> in the browser · {stepSays(steps[steps.length - 1])}</>
          ) : stopped > 0 ? (
            <><b>Stopped at step {stopped}</b> in the browser</>
          ) : (
            <><b>{steps.length === 1 ? "1 step" : `${steps.length} steps`}</b> in the browser{failed > 0 ? ` · ${failed} failed` : ` · ${took(steps.reduce((sum, step) => sum + step.ms, 0))}`}</>
          )}
        </span>
        <span>{on ? "Showing" : "View"}</span>
      </button>
    </div>
  );
}

/** The newest check of each turn goes under its last row. */
export function useSizeRows(slot: string | null, rows: readonly TimelineRow[]): ReadonlyMap<string, SizeCheck> {
  const checks = useSizeChecks();
  return useMemo(() => {
    const under = new Map<string, SizeCheck>();
    const mine = checks.filter((check) => chatOfSlot(check.slot) === slot && check.state === "done");
    if (mine.length === 0) return under;
    const runs = runsUnderRows(rows);
    for (const check of mine) {
      const row = rowOfTime(runs, check.at);
      if (row) under.set(row, check);
    }
    return under;
  }, [checks, slot, rows]);
}

/** One quiet line under the reply. */
export function SizesRow({ check }: { check: SizeCheck }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownSizes(check.slot)?.id === check.id;
  const count = Object.values(check.shots).reduce((sum, shot) => sum + shot.page.misfits.length, 0);
  return (
    <div className="chat-row">
      <button
        type="button"
        className="al-row"
        aria-pressed={on}
        onClick={() => {
          actions?.preview?.(check.slot);
          showSizes(check);
        }}
      >
        <span><b>3 sizes</b> · {count === 0 ? "all fit" : count === 1 ? "1 problem" : `${count} problems`}</span>
        <span>{on ? "Showing" : "View"}</span>
      </button>
    </div>
  );
}

/** Which row each proof goes under: the last of the turn its message started. */
export function useProofRows(rows: readonly TimelineRow[]): ReadonlyMap<string, PageProof> {
  const proofs = useProofs();
  return useMemo(() => {
    const under = new Map<string, PageProof>();
    for (const proof of proofs) {
      if (!proof.after || !proof.message) continue;
      const from = rows.findIndex((row) => row.kind === "user" && row.clientRequestId === proof.message);
      if (from < 0) continue;
      const next = rows.findIndex((row, i) => i > from && row.kind === "user");
      const last = rows[(next < 0 ? rows.length : next) - 1];
      under.set(last.id, proof);
    }
    return under;
  }, [proofs, rows]);
}

/** One quiet line under the reply. */
export function ProofRow({ proof }: { proof: PageProof }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownProof(proof.slot)?.id === proof.id;
  const seen = seenChanges(proof.changes);
  const where = pagePath(proof.url);
  if (seen.length === 0) {
    return (
      <div className="chat-row">
        <div className="ba-row" role="status">
          <span><b>No visible change</b> on {where}</span>
        </div>
      </div>
    );
  }
  const extras = seen.filter((change) => change.n === null).length;
  return (
    <div className="chat-row">
      <button
        type="button"
        className="ba-row"
        aria-pressed={on}
        title={where}
        onClick={() => {
          actions?.preview?.(proof.slot, proof.url);
          hideSteps(proof.slot);
          showProof(proof);
        }}
      >
        <span>
          <b>{seen.length === 1 ? "1 change" : `${seen.length} changes`}</b>
          {extras > 0 && ` · ${extras} not in your notes`}
        </span>
        <span className="ba-row-end">{on ? "Showing" : "Compare"}</span>
      </button>
    </div>
  );
}
