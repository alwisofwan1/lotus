"use client";

import { useCallback, useMemo } from "react";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { PaneActivityState } from "@/modules/workspace-shell/services/pane-activity";
import type { TasksLayout } from "@/modules/tasks/services/tasks-layout";
import { notesByKey, readTicketPlace, writeTicketPlaces } from "@/modules/tasks/services/ticket-sources";
import {
  countTasks,
  filterTasks,
  groupTasksByProject,
  isActiveTask,
  reorderWrites,
  type TaskSort,
  vocabularyByProject,
} from "@/modules/tasks/services/task-list";
import { trackerTaskKey } from "@/modules/tasks/services/task-mapping";
import {
  applyFilterRules,
  availableProperties,
  filterOptions,
  filterViewKey,
  ruleIsActive,
  type FilterIdentity,
  type FilterProperty,
  type TaskFilterRule,
} from "@/modules/tasks/services/task-filters";
import { capabilitiesOf, type TrackerTask } from "@/modules/tasks/types";

/** `null` is "All tasks"; `"active"` is the live view; anything else is a project id. */
export type TasksSelection = string | null | "active";

interface Options {
  board: TrackerBoard;
  activities: ReadonlyMap<string, PaneActivityState>;
  layout: TasksLayout;
  onLayoutChange: (patch: Partial<TasksLayout>) => void;
  selection: TasksSelection;
  query: string;
}

/**
 * What a Tasks list shows for one view: its filters, sort and search applied to the board, grouped
 * the way the list draws it, with the counts the navigation shows. Shared by the full Tasks surface
 * and the Canvas Dock's Tasks, so both lists answer every question the same way.
 */
export function useTaskListView({ board, activities, layout, onLayoutChange, selection, query }: Options) {
  const hideDone = layout.taskHideDone ?? true;
  const setHideDone = useCallback((next: boolean) => onLayoutChange({ taskHideDone: next }), [onLayoutChange]);
  /*
    Filters belong to the VIEW, as they do in Notion: "Assignee contains Me" set on one board stays
    on that board, and "All tasks" keeps its own. Kept in the layout, so a view opens tomorrow the
    way it was left — the old chips lived in component state and were gone the moment Tasks closed.
  */
  const viewKey = filterViewKey(selection);
  const rules = useMemo(() => layout.taskFilters?.[viewKey] ?? [], [layout.taskFilters, viewKey]);
  const taskFilters = layout.taskFilters;
  const setRules = useCallback(
    (next: TaskFilterRule[]) => {
      const all = { ...(taskFilters ?? {}) };
      if (next.length) all[viewKey] = next;
      else delete all[viewKey];
      onLayoutChange({ taskFilters: all });
    },
    [onLayoutChange, taskFilters, viewKey],
  );
  const me = layout.taskMe ?? null;
  const setMe = useCallback((next: FilterIdentity | null) => onLayoutChange({ taskMe: next }), [onLayoutChange]);
  const sort: TaskSort = layout.taskSort ?? "priority";
  const setSort = useCallback((next: TaskSort) => onLayoutChange({ taskSort: next }), [onLayoutChange]);

  const vocabularyOf = useMemo(() => vocabularyByProject(board.projectsById), [board.projectsById]);
  const keyOf = useCallback((task: TrackerTask) => trackerTaskKey(task, board.projectsById), [board.projectsById]);
  // A ticket is born in its source, so only projects that hold tasks can take a new one.
  const writableProjects = useMemo(
    () => board.projects.filter((project) => capabilitiesOf(project).holdsTasks),
    [board.projects],
  );

  /*
    Tickets matched with a note of the same key (PLAN S37): the "notes" badge and the Notes section.
    Empty unless a source asked for it AND a vault is there to match against — then nothing on
    screen mentions notes at all (SOURCES 05).
  */
  const notes = useMemo(() => notesByKey(board.tasks, board.projectsById), [board.projectsById, board.tasks]);
  const notesSet = useMemo(() => new Set(notes.keys()), [notes]);
  const notesPlace = board.projects.find((project) => project.source?.kind === "obsidian") ?? null;

  /*
    A ticket source's manual order is kept in the layout, not in its files — so its rows are given
    their place here, before anything sorts them. A Lotus task carries its own `position`.
  */
  const ticketOrder = layout.ticketOrder;
  const placed = useMemo(() => {
    if (!ticketOrder || Object.keys(ticketOrder).length === 0) return board.tasks;
    return board.tasks.map((task) => {
      const project = board.projectsById.get(task.projectId);
      if (!project?.source) return task;
      const place = readTicketPlace(ticketOrder, project.id, task.id, project.source.kind === "obsidian");
      return place === undefined ? task : { ...task, position: place };
    });
  }, [board.projectsById, board.tasks, ticketOrder]);

  const scoped = useMemo(() => {
    return selection === null
      ? placed
      : selection === "active"
        ? // The same question the count beside it answers — never the `cellId` claim alone.
          placed.filter((task) => isActiveTask(task, vocabularyOf(task), activities))
        : placed.filter((task) => task.projectId === selection);
  }, [activities, placed, selection, vocabularyOf]);

  const visible = useMemo(() => {
    // "Finished" is asked of each task's own project: `released` ends a vault ticket, `complete` a
    // Lotus task, and neither word means anything to the other.
    const found = filterTasks(scoped, { query, openOnly: hideDone }, { keyOf, vocabularyOf });
    return applyFilterRules(found, rules, me);
  }, [hideDone, keyOf, me, query, rules, scoped, vocabularyOf]);

  /*
    What the filter menus offer: the projects and tasks of THIS view. A single board lists its own
    people and statuses; "All tasks" lists every project's, grouped by whose words they are.
  */
  const viewProjects = useMemo(() => {
    if (typeof selection === "string" && selection !== "active") {
      const project = board.projectsById.get(selection);
      return project ? [project] : [];
    }
    const present = new Set(scoped.map((task) => task.projectId));
    const inView = board.projects.filter((project) => present.has(project.id));
    return inView.length ? inView : board.projects.filter((project) => !project.source);
  }, [board.projects, board.projectsById, scoped, selection]);
  const filterProperties = useMemo(() => availableProperties(scoped, viewProjects), [scoped, viewProjects]);
  const optionsFor = useCallback(
    (property: FilterProperty) => filterOptions(property, scoped, viewProjects),
    [scoped, viewProjects],
  );
  const filtering = rules.some(ruleIsActive);

  /*
    Project first, status inside it — decided when two vocabularies first had to share one list.
    A single project's view still reads as plain status sections, because only one group survives.
  */
  const groups = useMemo(() => groupTasksByProject(visible, board.projects, sort), [board.projects, sort, visible]);
  /*
    The rows exactly as the list draws them — project, then status section, then sort — so ↑ ↓ in
    an open task step to the row that was visually above or below it.
  */
  const drawnIds = useMemo(
    () => groups.flatMap((group) => group.sections.flatMap((section) => section.tasks.map((row) => row.id))),
    [groups],
  );

  const counts = useMemo(() => countTasks(board.tasks, vocabularyOf, activities), [activities, board.tasks, vocabularyOf]);
  const navProjects = useMemo(
    () =>
      board.projects.map((project) => ({
        ...project,
        taskCount: board.tasks.filter((task) => task.projectId === project.id).length,
      })),
    [board.projects, board.tasks],
  );

  /*
    One move is usually one write — the midpoint of the new neighbours. Sent through `editTask`,
    so the row moves at once and moves back if the store refuses.
  */
  const moveRow = useCallback(
    (section: readonly TrackerTask[], taskId: string, toIndex: number) => {
      const writes = reorderWrites(section, taskId, toIndex);
      // A section is one project's, so its rows all live in one place: a ticket source keeps them
      // in the layout, a workspace in its own store.
      const moved = board.tasks.find((task) => task.id === taskId);
      const project = moved ? board.projectsById.get(moved.projectId) : undefined;
      if (project?.source) {
        // Only rows the source still holds keep a place: a file deleted or renamed in Obsidian
        // must not keep one in the layout forever.
        const refs = new Set(board.tasks.filter((task) => task.projectId === project.id).map((task) => task.id));
        onLayoutChange({
          ticketOrder: writeTicketPlaces(ticketOrder ?? {}, project.id, refs, writes, project.source.kind === "obsidian"),
        });
        return;
      }
      for (const write of writes) void board.editTask(write.id, { position: write.position });
    },
    [board, onLayoutChange, ticketOrder],
  );

  return {
    hideDone,
    setHideDone,
    rules,
    setRules,
    me,
    setMe,
    sort,
    setSort,
    vocabularyOf,
    keyOf,
    writableProjects,
    notes,
    notesSet,
    notesPlace,
    scoped,
    visible,
    filterProperties,
    optionsFor,
    filtering,
    groups,
    drawnIds,
    counts,
    navProjects,
    moveRow,
  };
}

export type TaskListView = ReturnType<typeof useTaskListView>;
