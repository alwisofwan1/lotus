"use client";
import { ChevronDown } from "lucide-react";
import { liveOf, type TaskListProps } from "@/modules/tasks/components/TaskList";
import type { ProjectGroup } from "@/modules/tasks/services/task-list";
import type { TicketSourceKind } from "@/modules/tasks/services/ticket-sources";
import type { PaneActivityState } from "@/modules/workspace-shell/services/pane-activity";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import { capabilitiesOf, type TrackerTask } from "@/modules/tasks/types";
import { DockTaskRow } from "./DockTaskRow";

interface Props {
  groups: readonly ProjectGroup[];
  board: TrackerBoard;
  activities: ReadonlyMap<string, PaneActivityState>;
  keyOf: (task: TrackerTask) => string | null;
  selectedTaskId: string | null;
  /** Rows with a note matched by key, and where those notes live. */
  withNotes?: ReadonlySet<string>;
  notesKind?: TicketSourceKind;
  agentJump?: TaskListProps["agentJump"];
  onCanvasIds?: ReadonlySet<string>;
  onRevealOnCanvas?: (task: TrackerTask) => void;
  /** Present only in Manual order. */
  onMove?: (section: readonly TrackerTask[], taskId: string, toIndex: number) => void;
  onOpen: (task: TrackerTask) => void;
  onStartAgent: (task: TrackerTask) => void;
  selecting: boolean;
  picked: ReadonlySet<string>;
  onTogglePick: (task: TrackerTask, range: boolean) => void;
  /** Folded groups, keyed `projectId:status`, and folding one. */
  folded: ReadonlySet<string>;
  onToggleFold: (key: string) => void;
}

/**
 * The Dock's task list: one group per status (named with its project when the view holds more
 * than one), each foldable, as the full list's sections are. The rows are the project's own words,
 * so a vault ticket is never offered Lotus's statuses.
 */
export function DockTasksList({ groups, board, activities, keyOf, selectedTaskId, withNotes, notesKind, agentJump, onCanvasIds, onRevealOnCanvas, onMove, onOpen, onStartAgent, selecting, picked, onTogglePick, folded, onToggleFold }: Props) {
  return (
    <>
      {groups.flatMap((group) => {
        const caps = capabilitiesOf(group.project);
        return group.sections.map((section) => {
          const key = `${group.project.id}:${section.status}`;
          const shut = folded.has(key);
          const title = groups.length > 1 ? `${group.project.name} · ${section.label}` : section.label;
          const nudge =
            onMove && caps.reorder
              ? (task: TrackerTask, delta: -1 | 1) => {
                  const from = section.tasks.findIndex((row) => row.id === task.id);
                  const to = from + delta;
                  if (from !== -1 && to >= 0 && to < section.tasks.length) onMove(section.tasks, task.id, to);
                }
              : undefined;
          return (
            // The frame's group, with a fold: the same classes as DockGroup, so it looks the same.
            <section key={key} className="dock-group" aria-label={title} data-tone={section.tone}>
              <h3 className="dock-group-head">
                <button type="button" className="dock-tk-fold" aria-expanded={!shut} aria-label={`${shut ? "Show" : "Hide"} ${title}`} onClick={() => onToggleFold(key)}>
                  <ChevronDown size={11} strokeWidth={2.2} aria-hidden />
                </button>
                {title}
                <b>{section.tasks.length}</b>
              </h3>
              {shut ? null : (
                <div className="dock-group-rows">
                  {section.tasks.map((task) => {
                    const live = liveOf(task, activities);
                    return (
                      <DockTaskRow
                        key={task.id}
                        task={task}
                        taskKey={keyOf(task)}
                        project={board.projectsById.get(task.projectId)}
                        selected={task.id === selectedTaskId}
                        live={live}
                        notesKind={withNotes?.has(task.id) ? notesKind : undefined}
                        onOpen={onOpen}
                        onStartAgent={onStartAgent}
                        onShowAgent={live && task.cellId && agentJump?.has(task.cellId) ? agentJump.show : undefined}
                        showAgentLabel={agentJump?.label}
                        onRevealOnCanvas={onCanvasIds?.has(task.id) ? onRevealOnCanvas : undefined}
                        onEdit={caps.editRows ? board.editTask : undefined}
                        onNudge={nudge}
                        selecting={selecting}
                        picked={picked.has(task.id)}
                        onTogglePick={caps.editRows ? onTogglePick : undefined}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          );
        });
      })}
    </>
  );
}
