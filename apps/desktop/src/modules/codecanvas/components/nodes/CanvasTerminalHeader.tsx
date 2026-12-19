"use client";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { GitBranch, Globe, Terminal } from "lucide-react";
import type { TerminalRuntimeStatus } from "@/modules/codespace/services/terminal-session-registry";
import type { TerminalActivity } from "@/modules/codespace/services/terminal-activity-registry";
import { CanvasNodeFocusAction } from "./CanvasNodeFocusAction";
import { PaneHeader, PaneMark, type PaneStatus } from "./pane-header/PaneHeader";
import {
  normalizeTerminalLabel,
  TERMINAL_LABEL_MAX_LENGTH,
  terminalDisplayName,
} from "../../services/terminal/terminal-node-identity";

export interface CanvasTerminalHeaderProps {
  terminalNumber: number;
  label?: string;
  runtimeStatus: TerminalRuntimeStatus;
  /** Work axis (docs/adr/0004); shown in place of `live` while connected. */
  activity: TerminalActivity;
  currentCwd: string;
  assignedWorktree: string | null;
  worktreeActive?: boolean;
  browserActive?: boolean;
  onKill: () => void;
  onToggleWT: () => void;
  onToggleBrowser?: () => void;
  onFocus?: () => void;
  onRename?: (label: string) => void;
}

/**
 * The terminal's row on the Pane Header kit (pane-header/PaneHeader): a neutral prompt mark, the
 * name, the cwd or worktree as a quiet chip, a status pill only while something happens, then the
 * actions. Right-click the name to rename.
 */
export const CanvasTerminalHeader = memo(function CanvasTerminalHeader({
  terminalNumber,
  label,
  runtimeStatus,
  activity,
  currentCwd,
  assignedWorktree,
  worktreeActive = false,
  browserActive = false,
  onKill,
  onToggleWT,
  onToggleBrowser,
  onFocus,
  onRename,
}: CanvasTerminalHeaderProps) {
  const displayName = terminalDisplayName({ label, terminalNumber });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(displayName);
  const [renameError, setRenameError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const beginRename = useCallback(() => {
    if (!onRename) return;
    setDraft(displayName);
    setRenameError(null);
    setEditing(true);
  }, [displayName, onRename]);

  const cancelRename = useCallback(() => {
    setEditing(false);
    setRenameError(null);
  }, []);

  const commitRename = useCallback(() => {
    const next = normalizeTerminalLabel(draft);
    if (!next) {
      setRenameError("Enter a terminal name");
      inputRef.current?.focus();
      return;
    }
    if (next !== displayName) onRename?.(next);
    setEditing(false);
    setRenameError(null);
  }, [displayName, draft, onRename]);

  const isLive = runtimeStatus === "live";
  const isRunning = isLive && activity === "running";
  // The status speaks only when something happens: a command running, a start, a failure.
  const status: PaneStatus | null = isRunning
    ? { tone: "working", label: "Running" }
    : runtimeStatus === "starting"
      ? { tone: "starting", label: "Starting" }
      : runtimeStatus === "failed"
        ? { tone: "error", label: "Failed" }
        : null;

  const cwdLabel = currentCwd.split("/").filter(Boolean).pop() ?? currentCwd;

  const nameNode = editing ? (
    <input
      ref={inputRef}
      className="cth-name-input ph-name-input nodrag"
      aria-label="Terminal name"
      aria-invalid={renameError ? true : undefined}
      title={renameError ?? undefined}
      value={draft}
      maxLength={TERMINAL_LABEL_MAX_LENGTH}
      spellCheck={false}
      onChange={(event) => {
        setDraft(event.target.value);
        setRenameError(null);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commitRename();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancelRename();
        }
      }}
      onBlur={commitRename}
    />
  ) : (
    <span
      className="cth-name ph-name"
      title={onRename ? "Right-click to rename" : displayName}
      onContextMenu={onRename ? (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginRename();
      } : undefined}
    >
      {displayName}
    </span>
  );

  return (
    <PaneHeader
      className="cth-root"
      dataAttrs={{ "data-runtime": runtimeStatus }}
      mark={
        <PaneMark label="Terminal">
          <Terminal size={12} strokeWidth={1.9} aria-hidden />
        </PaneMark>
      }
      name={nameNode}
      context={
        assignedWorktree ? (
          <span className="ph-chip ph-chip--mono cth-loc cth-loc--worktree" title={assignedWorktree}>
            <GitBranch size={12} aria-hidden />
            {assignedWorktree}
          </span>
        ) : (
          <span className="ph-chip ph-chip--mono cth-loc" title={currentCwd}>{cwdLabel}</span>
        )
      }
      status={status}
      actions={
        <span className="cth-actions">
          <button
            className={`cth-action${worktreeActive ? " cth-action--active" : ""}`}
            aria-label="Worktree"
            aria-pressed={worktreeActive}
            onClick={(e) => { e.stopPropagation(); onToggleWT(); }}
          >
            WT
          </button>
          <button
            className={`cth-action${browserActive ? " cth-action--active" : ""}`}
            aria-label="Open browser preview"
            aria-pressed={browserActive}
            onClick={(e) => { e.stopPropagation(); onToggleBrowser?.(); }}
          >
            <Globe size={14} aria-hidden />
          </button>
          {onFocus && <CanvasNodeFocusAction onFocus={onFocus} className="cth-action cth-action--focus" iconSize={14} />}
          <button
            className="cth-action cth-action--kill"
            aria-label="Kill terminal"
            onClick={(e) => { e.stopPropagation(); onKill(); }}
          >
            ×
          </button>
        </span>
      }
    />
  );
});
