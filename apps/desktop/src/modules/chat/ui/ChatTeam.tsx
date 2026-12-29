"use client";

import { ChevronUp } from "lucide-react";
import { useState } from "react";

import { displayTitle } from "../domain/rail";
import { teamCounts, type TeamAgent } from "../domain/team";
import { stopDelegatedChat } from "../runtime/chat-runtime-client";
import { Elapsed } from "@/modules/workspace-shell/components/Elapsed";

// mockups/chat-lead-free.html: one quiet line at the top of the composer while agents work. It opens
// into a list; it opens by itself when an agent needs the user.

interface ChatTeamProps {
  leadId: string;
  /** `teamOf`; empty draws nothing. */
  team: readonly TeamAgent[];
  onOpen: (threadId: string) => void;
}

export function ChatTeam({ leadId, team, onOpen }: ChatTeamProps) {
  const waits = team.filter((a) => a.state === "needsYou").map((a) => a.thread.id).join(" ");
  // The user's own open or close holds until somebody else needs them.
  const [picked, setPicked] = useState<{ open: boolean; waits: string } | null>(null);
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  if (team.length === 0) return null;
  const open = picked?.waits === waits ? picked.open : waits !== "" || (picked?.open ?? false);
  const counts = teamCounts(team);

  const stop = async (id: string) => {
    setError(null);
    setStopping((all) => new Set(all).add(id));
    try {
      await stopDelegatedChat(leadId, id);
    } catch (reason) {
      setError(`Could not stop it: ${reason instanceof Error ? reason.message : String(reason)}`);
    } finally {
      setStopping((all) => new Set([...all].filter((other) => other !== id)));
    }
  };

  return (
    <div className="chat-team">
      <button type="button" className="chat-team-line" aria-expanded={open} onClick={() => setPicked({ open: !open, waits })}>
        <span className="chat-team-mark" data-state={counts.needsYou ? "needsYou" : "working"} aria-hidden />
        <span className="chat-team-counts">
          {counts.needsYou && <span data-tone="needsYou">{counts.needsYou}</span>}
          {counts.working && <span data-tone="working">{counts.working}</span>}
          {counts.done && <span>{counts.done}</span>}
        </span>
        <ChevronUp size={12} aria-hidden />
      </button>
      {open && (
        <ul className="chat-team-list" aria-label="Agents">
          {team.map(({ thread, state }) => {
            const title = thread.title ? displayTitle(thread.title) : "Untitled chat";
            return (
              <li key={thread.id} className="chat-team-row">
                <span className="chat-team-mark" data-state={state} aria-hidden />
                <span className="chat-team-title" title={thread.title ?? undefined}>{title}</span>
                <span className="chat-team-when" data-tone={state}>
                  {state === "needsYou" ? "needs you" : state === "done" ? "done" : thread.turnStartedAt ? <Elapsed since={thread.turnStartedAt} /> : "working"}
                </span>
                <button type="button" className="chat-queue-act" aria-label={`Open ${title}`} onClick={() => onOpen(thread.id)}>
                  Open
                </button>
                {state !== "done" && (
                  <button type="button" className="chat-queue-act" aria-label={`Stop ${title}`} disabled={stopping.has(thread.id)} onClick={() => void stop(thread.id)}>
                    Stop
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="chat-team-error" role="alert">{error}</p>}
    </div>
  );
}
