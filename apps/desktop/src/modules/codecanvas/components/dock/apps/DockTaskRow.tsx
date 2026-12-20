"use client";
import { memo, useRef, useState } from "react";
import { ArrowUpRight, Check, LocateFixed, MoreHorizontal, Play } from "lucide-react";
import { TaskPriorityGlyph, TaskStatusGlyph } from "@/modules/tasks/components/TaskGlyphs";
import { TicketSourceMark } from "@/modules/tasks/components/TicketSourceMark";
import { closeDetailsOnEscape, useCloseMenusOnOutsidePress } from "@/modules/tasks/components/details-menu";
import { ActivityBadge } from "@/modules/workspace-shell/components/ActivityBadge";
import { paneActivityLabel, type PaneActivityState } from "@/modules/workspace-shell/services/pane-activity";
import { LOTUS_VOCABULARY, statusLabel, statusTone, TASK_PRIORITY_ORDER, taskPriorityLabel } from "@/modules/tasks/services/task-vocabulary";
import type { TicketSourceKind } from "@/modules/tasks/services/ticket-sources";
import type { BridgePriority, BridgeTaskStatus } from "@/modules/codespace/services/bridge/task-store";
import { capabilitiesOf, type TrackerProject, type TrackerTask } from "@/modules/tasks/types";
import { useCanvasOcclusionLock } from "../../../hooks/useCanvasOcclusionLock";
import { DockRow } from "../DockList";

export interface DockTaskRowProps {
  task: TrackerTask;
  taskKey: string | null;
  project: TrackerProject | undefined;
  selected: boolean;
  /** What the pane on this task is doing, when that is worth saying. */
  live: PaneActivityState | null;
  /** The row has a note matched by key, and where that note lives. */
  notesKind?: TicketSourceKind;
  onOpen: (task: TrackerTask) => void;
  /** Opens the task with its Delegate menu open. */
  onStartAgent: (task: TrackerTask) => void;
  /** Present where this host can show the row's agent; the label is what it does. */
  onShowAgent?: (task: TrackerTask) => void;
  showAgentLabel?: string;
  /** Present when the task has a node on the board beside the Dock. */
  onRevealOnCanvas?: (task: TrackerTask) => void;
  /** Present where rows can be written. */
  onEdit?: (taskId: string, patch: Partial<Pick<TrackerTask, "status" | "priority">>) => void;
  /** Present only in Manual order, where rows can be put in order by hand. */
  onNudge?: (task: TrackerTask, delta: -1 | 1) => void;
  /** Selection mode: the lead is a tick box and a press ticks. */
  selecting: boolean;
  picked: boolean;
  /** Present where the row can be ticked. `range` is Shift held. */
  onTogglePick?: (task: TrackerTask, range: boolean) => void;
}

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

/**
 * One task in the Dock's list: status ring, two-line title, `#key · source`, and the status pill
 * with the assignee at rest. Hover swaps the side for Start agent (or Show agent) and ⋯, which
 * holds what the full list does with the row's own marks: status, priority, order, canvas, select.
 */
function DockTaskRowImpl(props: DockTaskRowProps) {
  const { task, taskKey, project, selected, live, notesKind, selecting, picked, onTogglePick } = props;
  useCloseMenusOnOutsidePress();
  const shift = useRef(false);
  const vocabulary = project?.vocabulary ?? LOTUS_VOCABULARY;
  const tone = statusTone(vocabulary, task.status);
  const hasPriority = capabilitiesOf(project).hasPriority;
  const assignee = task.assignees?.[0];

  const lead = selecting ? (
    <span className="dock-tk-tick" data-on={picked || undefined} data-off={!onTogglePick || undefined} aria-hidden>
      {picked ? <Check size={11} strokeWidth={3} /> : null}
    </span>
  ) : (
    <TaskStatusGlyph status={task.status} vocabulary={vocabulary} size={15} decorative />
  );

  const meta = (
    <>
      {taskKey ? <span className="dock-tk-key">{taskKey}</span> : null}
      {taskKey && project ? <span aria-hidden>·</span> : null}
      {project ? (
        <span className="dock-tk-source">
          {project.source ? <TicketSourceMark kind={project.source.kind} size={11} /> : project.color ? <i className="dock-tk-dot" style={{ background: project.color }} aria-hidden /> : null}
          {project.name}
        </span>
      ) : null}
      {hasPriority && task.priority !== "none" ? (
        <span className="dock-tk-priority" title={`Priority ${taskPriorityLabel(task.priority).toLowerCase()}`}>
          <TaskPriorityGlyph priority={task.priority} decorative />
        </span>
      ) : null}
      {notesKind ? (
        <span className="dock-tk-notes" title="Has a note with the same key">
          <TicketSourceMark kind={notesKind} size={10} />
          notes
        </span>
      ) : null}
      {props.onRevealOnCanvas ? (
        <span className="dock-tk-oncanvas">
          <LocateFixed size={10} aria-hidden />
          on canvas
        </span>
      ) : null}
    </>
  );

  const side = (
    <>
      {live ? (
        <span className="dock-tk-live" role="img" aria-label={`Agent ${paneActivityLabel(live.activity)}`}>
          <ActivityBadge activity={live.activity} since={live.since} compact />
        </span>
      ) : null}
      <span className="dock-tk-pill" data-tone={tone}>
        {statusLabel(vocabulary, task.status)}
      </span>
      {assignee ? (
        <span className="dock-tk-avatar" title={assignee.name} aria-label={`Assignee ${assignee.name}`}>
          {initials(assignee.name)}
        </span>
      ) : null}
    </>
  );

  const hoverActions = selecting ? null : (
    <>
      {props.onShowAgent ? (
        <button
          type="button"
          className="dock-tk-icon"
          title={props.showAgentLabel ?? "Show agent"}
          aria-label={`${props.showAgentLabel ?? "Show agent"}: ${task.title}`}
          onClick={() => props.onShowAgent?.(task)}
        >
          <ArrowUpRight size={14} strokeWidth={1.9} aria-hidden />
        </button>
      ) : (
        <button type="button" className="dock-tk-icon" title="Start agent" aria-label={`Start agent: ${task.title}`} onClick={() => props.onStartAgent(task)}>
          <Play size={13} strokeWidth={1.9} aria-hidden />
        </button>
      )}
      <RowMenu {...props} vocabulary={vocabulary} hasPriority={hasPriority} />
    </>
  );

  return (
    <div
      className="dock-tk-row"
      data-task-id={task.id}
      title={project ? `${project.name} · ${task.title}` : task.title}
      onClickCapture={(event) => {
        shift.current = event.shiftKey;
      }}
    >
      <DockRow
        lead={lead}
        title={task.title}
        meta={meta}
        side={side}
        hoverActions={hoverActions}
        selected={selecting ? picked : selected}
        onOpen={() => {
          if (!selecting) props.onOpen(task);
          else onTogglePick?.(task, shift.current);
        }}
      />
    </div>
  );
}

export const DockTaskRow = memo(DockTaskRowImpl);

/** The row's ⋯: the full list's row marks and badges, as menu items. */
function RowMenu({
  task,
  vocabulary,
  hasPriority,
  onOpen,
  onEdit,
  onNudge,
  onRevealOnCanvas,
  onShowAgent,
  showAgentLabel,
  onTogglePick,
}: DockTaskRowProps & { vocabulary: typeof LOTUS_VOCABULARY; hasPriority: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  // An open menu parks a Canvas Browser Node's native WebView, as every Dock popover does.
  const [open, setOpen] = useState(false);
  useCanvasOcclusionLock(open, "dock-task-row-menu");
  const run = (action: () => void) => () => {
    if (ref.current) ref.current.open = false;
    action();
  };
  return (
    <details ref={ref} data-menu className="dock-tk-menu" onKeyDown={closeDetailsOnEscape} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="dock-tk-icon" title="More" aria-label={`More: ${task.title}`}>
        <MoreHorizontal size={14} strokeWidth={1.9} aria-hidden />
      </summary>
      <div className="dock-tk-menu-pop" role="menu">
        <button type="button" role="menuitem" onClick={run(() => onOpen(task))}>
          Open
        </button>
        {onShowAgent ? (
          <button type="button" role="menuitem" onClick={run(() => onShowAgent(task))}>
            {showAgentLabel ?? "Show agent"}
          </button>
        ) : null}
        {onRevealOnCanvas ? (
          <button type="button" role="menuitem" onClick={run(() => onRevealOnCanvas(task))}>
            Show on canvas
          </button>
        ) : null}
        {onTogglePick ? (
          <button type="button" role="menuitem" onClick={run(() => onTogglePick(task, false))}>
            Select
          </button>
        ) : null}
        {onNudge ? (
          <>
            <button type="button" role="menuitem" onClick={run(() => onNudge(task, -1))}>
              Move up
            </button>
            <button type="button" role="menuitem" onClick={run(() => onNudge(task, 1))}>
              Move down
            </button>
          </>
        ) : null}
        {onEdit ? (
          <>
            <p className="dock-tk-menu-head">Status</p>
            {vocabulary.order.map((status) => (
              <button
                key={status}
                type="button"
                role="menuitemradio"
                aria-checked={status === task.status}
                onClick={run(() => onEdit(task.id, { status: status as BridgeTaskStatus }))}
              >
                <TaskStatusGlyph status={status as BridgeTaskStatus} vocabulary={vocabulary} size={13} decorative />
                {statusLabel(vocabulary, status)}
              </button>
            ))}
            {hasPriority ? (
              <>
                <p className="dock-tk-menu-head">Priority</p>
                {TASK_PRIORITY_ORDER.map((priority) => (
                  <button
                    key={priority}
                    type="button"
                    role="menuitemradio"
                    aria-checked={priority === task.priority}
                    onClick={run(() => onEdit(task.id, { priority: priority as BridgePriority }))}
                  >
                    <TaskPriorityGlyph priority={priority} decorative />
                    {taskPriorityLabel(priority)}
                  </button>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  );
}
