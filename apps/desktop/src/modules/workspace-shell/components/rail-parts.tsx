"use client";

import { useEffect, useRef, useState } from "react";
import { useAgeNow } from "@/modules/workspace-shell/components/ActivityBadge";
import { formatPaneActivityAge } from "@/modules/workspace-shell/services/pane-activity";
import { paneCountLabel } from "@/modules/workspace-shell/services/cell-mapping";
import type { RailFrame, RailPane, RailWorkspace } from "@/modules/workspace-shell/types";

/** The small pieces of `WorkspaceRail`: its labels, counts, search filter and rename field. */
/** "done · 2m": a finished turn nobody opened, and how long it has waited. */
export function UnreadLabel({ since }: { since?: number }) {
  const now = useAgeNow(typeof since === "number");
  const age = now !== null && since !== undefined ? formatPaneActivityAge(now - since) : null;
  const text = age ? `done · ${age}` : "done";
  return (
    <span className="ws-rail-unread" title={`Turn finished${age ? ` ${age} ago` : ""}, not opened yet`}>
      {text}
    </span>
  );
}

/** "4m" beside the working ring; nothing under a minute. */
export function WorkingAge({ since }: { since?: number }) {
  const now = useAgeNow(typeof since === "number");
  const age = now !== null && since !== undefined ? formatPaneActivityAge(now - since) : null;
  return age ? <span className="ws-rail-item-age">{age}</span> : null;
}

/** A lit dot and a number in one state's hue: what a collapsed folder or group still has to say. */
export function StatusCount({ tone, count, what }: { tone: "ask" | "warn" | "result"; count: number; what: string }) {
  const label = `${count} ${what}`;
  return (
    <span className="ws-rail-count" data-tone={tone} title={label} aria-label={label}>
      {count}
    </span>
  );
}

/**
 * A folded group's right end, in the folded folder's own vocabulary and order: asks, failures,
 * unread results, the working ring, then how many panes it holds. One chip says all of it, so
 * folding a group never hides the state worth acting on.
 */
export function FrameCounts({ panes }: { panes: RailPane[] }) {
  const asks = panes.filter((pane) => pane.activity === "needs-you").length;
  const failed = panes.filter((pane) => pane.activity === "failed").length;
  const unread = panes.filter((pane) => pane.unread).length;
  const working = panes.filter((pane) => pane.activity === "working").length;
  return (
    <span className="ws-rail-frame-counts">
      {asks ? <StatusCount tone="ask" count={asks} what="waiting for you" /> : null}
      {failed ? <StatusCount tone="warn" count={failed} what="failed" /> : null}
      {unread ? <StatusCount tone="result" count={unread} what="finished, not opened" /> : null}
      {working ? (
        <span className="ws-rail-group-working" role="img" aria-label={`${working} working`} title={`${working} working`} />
      ) : null}
      <span className="ws-rail-count" data-quiet="true" title={paneCountLabel(panes.length)}>
        {panes.length}
      </span>
    </span>
  );
}

const FRAME_STATUS_LABEL: Record<RailFrame["status"], string | null> = {
  "needs-you": "Needs you",
  failed: "Failed",
  working: "Working",
  unread: "New result",
  idle: null,
};

/** What a screen reader hears: name, status (when there is one) and count. */
export function frameLabel(frame: RailFrame): string {
  return [frame.name, FRAME_STATUS_LABEL[frame.status], paneCountLabel(frame.paneCount)].filter(Boolean).join(", ");
}

/**
 * Line two of a pane row at rest. The runner's logo already names the CLI one column to the left,
 * so "Claude" under every row said nothing. The agent's handle (what an @mention uses) does, when
 * the title is not already that handle; else the runner word, else the pane's own meta.
 */
export function paneSubtitle(pane: RailPane): string {
  if (pane.persona && pane.persona !== pane.title) return pane.persona;
  return pane.runner?.label || pane.meta;
}

/** The folder as a search shows it: all of it when its name matches, else only the matching rows. */
export function matchingWorkspace(workspace: RailWorkspace, needle: string): RailWorkspace | null {
  if (workspace.name.toLowerCase().includes(needle)) return workspace;
  const matches = (pane: RailPane) =>
    `${pane.title} ${pane.meta} ${pane.runner?.label ?? ""} ${pane.persona ?? ""}`.toLowerCase().includes(needle);
  const panes = workspace.panes.filter(matches);
  // A Frame matches by its own name or by a member's; the rail then shows it as one row.
  const frames = workspace.frames?.filter((frame) =>
    frame.name.toLowerCase().includes(needle) || panes.some((pane) => frame.paneIds.includes(pane.id)),
  );
  const loosePanes = workspace.loosePanes?.filter(matches);
  if (!panes.length && !frames?.length) return null;
  return { ...workspace, panes, ...(workspace.frames ? { frames, loosePanes } : {}) };
}


/**
 * Renaming happens in place, on the row itself.
 *
 * A dialog for one short string is a dialog that has to be dismissed; the row already shows the
 * name in the right place and at the right width. Enter and blur commit, Escape restores — the
 * three keys anyone tries. An empty or unchanged name is simply not a rename, which is why the
 * commit is filtered here rather than leaving the engine to guess.
 */
export function RenameField({
  name,
  label,
  onCommit,
  onCancel,
}: {
  name: string;
  label?: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(name);
  // Selecting the whole name is what makes "type over it" work, which is what a rename usually is.
  useEffect(() => {
    inputRef.current?.select();
  }, []);

  const commit = () => {
    const next = value.trim();
    if (!next || next === name) {
      onCancel();
      return;
    }
    onCommit(next);
  };

  return (
    <input
      ref={inputRef}
      className="ws-rail-group-input"
      aria-label={label ?? `Workspace name ${name}`}
      value={value}
      autoFocus
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
        // The rail's own shortcuts must not fire while someone is typing a folder name.
        event.stopPropagation();
      }}
    />
  );
}
