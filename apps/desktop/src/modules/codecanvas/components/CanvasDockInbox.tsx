"use client";
import { formatWaiting, NEEDS_YOU_SOURCE_LABEL, type NeedsYouEntry } from "../services/needs-you-queue";

interface Props {
  /** The one Needs-you queue (S5): agents and the Dock apps' asks, oldest first. */
  entries: readonly NeedsYouEntry[];
  /** An agent's card: the Dock steps aside and the camera flies to its node. */
  onFocusAgent: (nodeId: string) => void;
}

/**
 * The Dock's Inbox: one calm list of everything that waits for the user — the same queue the
 * Agents tab's Needs-you lane and Automation's "waiting elsewhere" read, so the three agree.
 *
 * Each card says who, what for, and one quiet "Open". No inline approve: answering happens where
 * the ask lives (the terminal, the Factory run, the Automation row), never in a busy list.
 */
export function CanvasDockInbox({ entries, onFocusAgent }: Props) {
  if (entries.length === 0) {
    return (
      <div className="canvas-dock-inbox" data-empty="true">
        <p className="canvas-dock-inbox-empty">Nothing needs you</p>
      </div>
    );
  }
  return (
    <div className="canvas-dock-inbox">
      <ul className="canvas-dock-inbox-list" aria-label={`${entries.length} waiting`}>
        {entries.map((entry) => {
          const source = entry.source ?? "agent";
          const tag = NEEDS_YOU_SOURCE_LABEL[source];
          const line = entry.headline ?? (source === "agent" ? "Waiting for your answer" : "");
          const waited = formatWaiting(entry.waitingMs);
          const open = source === "agent" ? () => onFocusAgent(entry.id) : () => entry.onOpen?.();
          return (
            <li key={`${source}:${entry.id}`}>
              <button
                type="button"
                className="canvas-dock-card"
                data-source={source}
                aria-label={`Open ${entry.name}, ${tag}${waited ? `, waiting ${waited}` : ""}`}
                onClick={open}
              >
                <span className="canvas-dock-card-avatar" aria-hidden>
                  {initial(source === "agent" ? entry.name : tag)}
                </span>
                <span className="canvas-dock-card-body">
                  <span className="canvas-dock-card-title">
                    <span className="canvas-dock-card-name">{entry.name}</span>
                    <span className="canvas-dock-card-tag">{tag}</span>
                  </span>
                  {line ? <span className="canvas-dock-card-line">{line}</span> : null}
                </span>
                <span className="canvas-dock-card-go" aria-hidden>
                  Open
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The avatar letter: an agent's name ("claude · auth" → "C"), else its source ("Factory" → "F"). */
function initial(name: string): string {
  const match = name.match(/[\p{L}\p{N}]/u);
  return match ? match[0].toUpperCase() : "·";
}
