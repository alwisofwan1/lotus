"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { TaskBulkBar } from "@/modules/tasks/components/TaskBulkBar";
import { TasksToast } from "@/modules/tasks/components/TasksToast";
import { LOTUS_VOCABULARY, statusLabel, taskPriorityLabel } from "@/modules/tasks/services/task-vocabulary";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import { capabilitiesOf, type TrackerTask } from "@/modules/tasks/types";

/**
 * Rows ticked for a bulk action (Tasks revamp D8): ticking (Shift ranges from the last tick), the
 * bar that sets status or priority on all of them, and the toast that puts every row back.
 * `shownIds` is what the eye can see, in order — what a range and "select all" walk.
 */
export function useTaskBulk(board: TrackerBoard, shownIds: readonly string[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const pickAnchor = useRef<string | null>(null);
  /** The last bulk change, kept so its toast can put every row back. */
  const [bulkUndo, setBulkUndo] = useState<{ message: string; before: TrackerTask[] } | null>(null);

  const pickable = useCallback(
    (id: string) => {
      const task = board.tasks.find((row) => row.id === id);
      return Boolean(task && capabilitiesOf(board.projectsById.get(task.projectId)).editRows);
    },
    [board.projectsById, board.tasks],
  );
  const togglePick = useCallback(
    (task: TrackerTask, range: boolean) => {
      // Read before the updater runs: React may run it after the anchor below has moved.
      const from = pickAnchor.current ? shownIds.indexOf(pickAnchor.current) : -1;
      setPicked((current) => {
        const next = new Set(current);
        const to = shownIds.indexOf(task.id);
        if (range && from !== -1 && to !== -1) {
          const [a, b] = from < to ? [from, to] : [to, from];
          for (const id of shownIds.slice(a, b + 1)) if (pickable(id)) next.add(id);
        } else if (!next.delete(task.id)) {
          next.add(task.id);
        }
        return next;
      });
      pickAnchor.current = task.id;
    },
    [pickable, shownIds],
  );
  const pickAllVisible = () => setPicked(new Set(shownIds.filter(pickable)));
  const clearPicks = useCallback(() => setPicked(new Set()), []);
  const pickedTasks = useMemo(() => board.tasks.filter((task) => picked.has(task.id)), [board.tasks, picked]);
  /*
    Status is offered when every ticked row speaks ONE vocabulary — compared by the vocabulary, not
    the project: every Lotus workspace shares Lotus's, so ticking rows from two workspaces still
    sets status. Only a mix with a vault (other words) hides it.
  */
  const bulkVocabulary = useMemo(() => {
    const vocabularies = new Set(pickedTasks.map((task) => board.projectsById.get(task.projectId)?.vocabulary ?? LOTUS_VOCABULARY));
    return vocabularies.size === 1 ? [...vocabularies][0] : null;
  }, [board.projectsById, pickedTasks]);
  const editPicked = async (patch: Partial<Pick<TrackerTask, "status" | "priority">>, what: string) => {
    const before = pickedTasks.map((task) => ({ ...task }));
    setPicked(new Set());
    // One write per row: the store has no batch call, and each row keeps its own rollback. Waited
    // for, so the toast reports what was saved — the board's own error line keeps only the last
    // write's answer, and a later success would wipe an earlier failure from it.
    const errors = await Promise.all(before.map((task) => board.editTask(task.id, patch)));
    const saved = before.filter((_, index) => errors[index] === null);
    const firstError = errors.find((error) => error !== null);
    const noun = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
    setBulkUndo({
      message: !firstError
        ? `${noun(saved.length)} → ${what}`
        : saved.length === 0
          ? `Nothing changed: ${firstError}`
          : `${saved.length} of ${noun(before.length)} → ${what} · ${before.length - saved.length} failed: ${firstError}`,
      before: saved,
    });
  };

  const bar =
    pickedTasks.length > 0 ? (
      <TaskBulkBar
        count={pickedTasks.length}
        vocabulary={bulkVocabulary}
        canSetPriority={pickedTasks.every((task) => capabilitiesOf(board.projectsById.get(task.projectId)).hasPriority)}
        onStatus={(status) => void editPicked({ status }, statusLabel(bulkVocabulary ?? LOTUS_VOCABULARY, status))}
        onPriority={(priority) => void editPicked({ priority }, `priority ${taskPriorityLabel(priority).toLowerCase()}`)}
        onSelectAll={pickAllVisible}
        onClear={clearPicks}
      />
    ) : null;

  /** The undo toast; `held` while another toast (a trashed ticket's) has the spot. */
  const toast = (held: boolean) =>
    bulkUndo && !held ? (
      <TasksToast
        label="Bulk change"
        message={bulkUndo.message}
        action={bulkUndo.before.length ? "Undo" : "Dismiss"}
        onAction={() => {
          for (const task of bulkUndo.before) void board.editTask(task.id, { status: task.status, priority: task.priority });
          setBulkUndo(null);
        }}
        onDismiss={() => setBulkUndo(null)}
      />
    ) : null;

  return { picked, pickable, togglePick, pickAllVisible, clearPicks, bar, toast };
}
