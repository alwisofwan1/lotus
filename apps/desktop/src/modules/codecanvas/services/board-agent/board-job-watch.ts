"use client";
import { useEffect, useMemo, useState } from "react";
import { useStore, useStoreApi, type Node } from "@xyflow/react";
import { agentStatusRegistry, type AgentStatusSnapshot } from "../agent-status-registry";
import { agentTurnRegistry } from "../agent-turn-registry";
import { agentStateRegistry } from "../narration/agent-state-registry";
import { boardAgentStore, useBoardConversation } from "./board-agent-store";
import { addressIn } from "./board-compare";
import { jobView, type BoardJob, type JobView } from "./board-build";

/** The jobs whose agent was seen at work since Lotus started. */
const worked = new Set<string>();
/** The jobs that ended since Lotus started, not those of an earlier day. */
const ended = new Set<string>();
/** The agent's last words can come a moment after its turn ended. */
const WORDS_MS = 3_000;
const quiet = new Map<string, number>();
const TICK_MS = 1_000;

export const endedJustNow = (jobId: string): boolean => ended.has(jobId);
/** The agent gets the job once more. */
export function workAgain(jobId: string): void {
  worked.delete(jobId);
  ended.delete(jobId);
}

function look(job: BoardJob, nodes: readonly Node[], live: readonly AgentStatusSnapshot[]): JobView {
  const now = live.find((s) => s.id === job.agentId);
  return jobView(job, {
    node: nodes.find((n) => n.id === job.agentId),
    live: now,
    state: now?.hookPaneId ? agentStateRegistry.get(now.hookPaneId) : undefined,
    fact: now?.hookPaneId ? agentTurnRegistry.get(now.hookPaneId) : undefined,
    worked: worked.has(job.id),
    now: Date.now(),
  });
}

/** Follows the jobs of every Board, also while none is in Focus: the user goes to look at the agent and comes back. */
export function useBoardJobWatch(): void {
  const store = useStoreApi();
  useEffect(() => {
    const check = () => {
      const nodes = store.getState().nodes as Node[];
      const live = agentStatusRegistry.list();
      for (const [boardId, job] of boardAgentStore.openJobs()) {
        const { phase } = look(job, nodes, live);
        if (phase === "working" || phase === "asks") worked.add(job.id);
        else if (phase === "done") {
          const pane = live.find((s) => s.id === job.agentId)?.hookPaneId;
          const reply = pane ? agentStateRegistry.get(pane)?.lastReply : undefined;
          const said = reply && reply.at > (job.since ?? job.at) ? reply.text : null;
          const since = quiet.get(job.id) ?? Date.now();
          quiet.set(job.id, since);
          if (said === null && Date.now() - since < WORDS_MS) continue;
          quiet.delete(job.id);
          ended.add(job.id);
          boardAgentStore.setJob(boardId, { ...job, doneAt: Date.now(), url: addressIn(said ?? "") ?? job.url });
        }
      }
    };
    const timer = setInterval(check, TICK_MS);
    const leave = agentStatusRegistry.subscribe(check);
    return () => {
      clearInterval(timer);
      leave();
    };
  }, [store]);
}

export interface BoardJobView extends BoardJob {
  view: JobView;
}

/** The jobs of one Board, as they are now. */
export function useBoardJobs(boardId: string): BoardJobView[] {
  const { jobs } = useBoardConversation(boardId);
  const nodes = useStore((s) => s.nodes) as Node[];
  const [tick, setTick] = useState(0);
  const open = jobs?.some((job) => !job.doneAt) ?? false;
  useEffect(() => {
    if (!open) return;
    const again = () => setTick((n) => n + 1);
    const timer = setInterval(again, TICK_MS);
    const leave = [agentStatusRegistry.subscribe(again), agentStateRegistry.subscribe(again)];
    return () => {
      clearInterval(timer);
      leave.forEach((stop) => stop());
    };
  }, [open]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick`: the agents' state is outside React
  return useMemo(() => (jobs ?? []).map((job) => ({ ...job, view: look(job, nodes, agentStatusRegistry.list()) })), [jobs, nodes, tick]);
}
