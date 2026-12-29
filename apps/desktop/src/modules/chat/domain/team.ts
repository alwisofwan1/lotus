// The team line over the composer (mockups/chat-lead-free.html): the chats this one handed work to,
// while any of them works or waits on the user. The lead itself is free, so it is talked to as usual.

import type { ChatThread } from "../runtime/chat-runtime-client";
import { isVerifier, railChildren, railTreeState } from "./rail";

export interface TeamAgent {
  thread: ChatThread;
  /** needsYou: it, or a chat under it, waits on the user. */
  state: "working" | "needsYou" | "done";
}

/** The team while it has work: who needs the user first, then who works, then who finished in this
 *  round. Empty once nobody works, so the line goes away. */
export function teamOf(lead: ChatThread, threads: readonly ChatThread[]): TeamAgent[] {
  const children = railChildren(threads);
  const all = (children.get(lead.id) ?? [])
    .filter((thread) => !thread.archived && !isVerifier(thread))
    .map((thread): TeamAgent => {
      const tree = railTreeState(thread, children);
      const working = tree === "running" || thread.verify?.status === "verifying";
      return { thread, state: tree === "waiting" ? "needsYou" : working ? "working" : "done" };
    });
  const live = all.filter((a) => a.state !== "done");
  if (live.length === 0) return [];
  // A lead keeps its old agents for days; "done" counts only those that ran beside the ones at work.
  const since = Math.min(...live.map((a) => a.thread.turnStartedAt ?? a.thread.createdAt));
  const done = all.filter((a) => a.state === "done" && (a.thread.lastTurnEndedAt ?? 0) >= since);
  return [...live.filter((a) => a.state === "needsYou"), ...live.filter((a) => a.state === "working"), ...done];
}

/** "1 needs you", "2 agents working", "1 done"; a count of zero is left out. */
export function teamCounts(team: readonly TeamAgent[]): { needsYou: string | null; working: string | null; done: string | null } {
  const count = (state: TeamAgent["state"]) => team.filter((a) => a.state === state).length;
  const [needsYou, working, done] = [count("needsYou"), count("working"), count("done")];
  return {
    needsYou: needsYou ? `${needsYou} ${needsYou === 1 ? "needs" : "need"} you` : null,
    working: working ? `${working} ${working === 1 ? "agent" : "agents"} working` : null,
    done: done ? `${done} done` : null,
  };
}
