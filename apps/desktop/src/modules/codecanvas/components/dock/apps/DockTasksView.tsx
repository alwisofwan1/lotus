"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, ListTodo, LocateFixed, Plus } from "lucide-react";
import "@/styles/tasks.css";
import { createTauriFactoryRunClient, type FactoryRef, type FactoryRunClient } from "@/modules/factory";
import type { GhAccount } from "@/modules/connectors/services/connectors-api";
import { SourceHealthBanner } from "@/modules/tasks/components/SourceHealthBanner";
import { liveOf, type TaskListProps } from "@/modules/tasks/components/TaskList";
import { useTaskListView, type TasksSelection } from "@/modules/tasks/hooks/useTaskListView";
import { useTaskDetail } from "@/modules/tasks/hooks/useTaskDetail";
import { useTaskBulk } from "@/modules/tasks/hooks/useTaskBulk";
import { useTaskSourceDialogs, type TasksVault } from "@/modules/tasks/hooks/useTaskSourceDialogs";
import type { FindIssueCheckout } from "@/modules/tasks/hooks/useIssueCheckout";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import { createTauriGitHubIssuesClient, type GitHubIssuesClient } from "@/modules/tasks/services/github-issues-source";
import { createTauriNotionSourceClient, type NotionSourceClient } from "@/modules/tasks/services/notion-source";
import type { ClosedWorkspaceTaskClient } from "@/modules/tasks/services/closed-workspace-tasks";
import type { TaskSpawner } from "@/modules/tasks/services/task-spawner";
import type { TasksLayout } from "@/modules/tasks/services/tasks-layout";
import type { PaneActivityState } from "@/modules/workspace-shell/services/pane-activity";
import type { TrackerTask } from "@/modules/tasks/types";
import { DockAppFrame, DockPrimaryButton, DockStatus, type DockDetail } from "../DockAppFrame";
import { DockScope } from "../DockScope";
import { DockFind } from "../DockFind";
import { DockEmpty, focusFirstDockRow } from "../DockList";
import { DockTasksList } from "./DockTasksList";
import { DockTaskFilterMenu, DockTaskViewMenu, taskFilterChips } from "./DockTasksMenus";
import { DockTasksManagePage, taskScope, type DockTasksPage } from "./DockTasksScope";

export interface DockTasksViewProps {
  /** The window's one tracker board (useOptionalSharedTrackerBoard). */
  board: TrackerBoard;
  activities: ReadonlyMap<string, PaneActivityState>;
  vault: TasksVault;
  /** How a delegated agent opens: a terminal on this canvas. Null: Delegate says why not. */
  spawner: TaskSpawner | null;
  delegateUnavailable?: string;
  /** The board's folder: a ticket is delegated to the workspace there unless another is picked. */
  defaultTargetFolder?: string | null;
  /** Tasks with a node on the board beside the Dock, and showing that node. */
  canvasTasks?: { ids: ReadonlySet<string>; reveal: (taskId: string) => void };
  /** Showing a row's agent on the canvas. */
  agentJump?: TaskListProps["agentJump"];
  /** Opens on this task (the Inbox's row). Read once: remount to open another. */
  initialSelectedTaskId?: string | null;
  layout: TasksLayout;
  onLayoutChange: (patch: Partial<TasksLayout>) => void;
  /** Closes the Dock: after a delegation worked, so the new agent is seen. */
  onClose: () => void;
  onOpenConnectors?: () => void;
  onOpenFactoryRun?: (repo: string, issue: FactoryRef, tab?: "chief") => void;
  /** Injected by tests; the Tauri ones otherwise. */
  closedWorkspaceClient?: ClosedWorkspaceTaskClient;
  notionClient?: NotionSourceClient;
  githubClient?: Pick<GitHubIssuesClient, "listRepos" | "forget" | "readIssue">;
  factoryClient?: FactoryRunClient;
  ghAccounts?: GhAccount[] | null;
  findCheckout?: FindIssueCheckout;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/**
 * Tasks in the Canvas Dock, in the Dock's one frame (mockups/dock-redesign.html, option A): the
 * sidebar is the scope menu, search and filters are one row, the list is full width, and a task
 * opens over it in the panel for its kind. The same board, hooks and panels as the full Tasks
 * surface (useTaskListView, useTaskDetail, useTaskBulk, useTaskSourceDialogs), so nothing the
 * full surface does is missing here — it only moved.
 */
export function DockTasksView(props: DockTasksViewProps) {
  const { board, activities, vault, spawner, delegateUnavailable, defaultTargetFolder = null, canvasTasks, agentJump, initialSelectedTaskId = null, layout, onLayoutChange, onClose } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<TasksSelection>(null);
  const [query, setQuery] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialSelectedTaskId);
  /** A page over the list that is not a task: the vault's folder, closed workspaces' tasks. */
  const [page, setPage] = useState<DockTasksPage | null>(null);
  const [vaultFormRequest, setVaultFormRequest] = useState(0);
  /** Selection mode: rows tick instead of opening (the full list's tick boxes). */
  const [selecting, setSelecting] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());

  const notion = useMemo(() => props.notionClient ?? createTauriNotionSourceClient(), [props.notionClient]);
  const github = useMemo(() => props.githubClient ?? createTauriGitHubIssuesClient(), [props.githubClient]);
  const factoryRuns = useMemo(() => props.factoryClient ?? createTauriFactoryRunClient(), [props.factoryClient]);

  const openTask = useCallback((id: string | null) => {
    setPage(null);
    setSelectedTaskId(id);
  }, []);
  const list = useTaskListView({ board, activities, layout, onLayoutChange, selection, query });
  const detail = useTaskDetail({
    board,
    sources: vault.sources,
    spawner,
    delegateUnavailable,
    defaultTargetFolder,
    selectedTaskId,
    setSelectedTaskId: openTask,
    drawnIds: list.drawnIds,
    onClose,
    notion,
    github,
    factoryRuns,
    findCheckout: props.findCheckout,
    onOpenFactoryRun: props.onOpenFactoryRun,
    keyOf: list.keyOf,
    vocabularyOf: list.vocabularyOf,
    notes: list.notes,
    notesPlace: list.notesPlace,
  });
  /** Rows the eye can see: drawn, and not inside a folded group. What a range and Select all walk. */
  const shownIds = useMemo(
    () =>
      list.groups.flatMap((group) =>
        group.sections.filter((section) => !folded.has(`${group.project.id}:${section.status}`)).flatMap((section) => section.tasks.map((row) => row.id)),
      ),
    [folded, list.groups],
  );
  const bulk = useTaskBulk(board, shownIds);
  const { clearPicks } = bulk;
  const selectView = useCallback(
    (next: TasksSelection) => {
      // Each view keeps its own filters; ticks are about rows in view, so they do not carry over.
      setSelection(next);
      setSelectedTaskId(null);
      setPage(null);
      clearPicks();
    },
    [clearPicks],
  );
  const openPage = (next: DockTasksPage, openVaultForm = false) => {
    setSelectedTaskId(null);
    setPage(next);
    if (openVaultForm) setVaultFormRequest((value) => value + 1);
  };
  const sources = useTaskSourceDialogs({
    board,
    vault,
    notion,
    github,
    ghAccountsOverride: props.ghAccounts,
    selection,
    selectView,
    setSelectedTaskId: openTask,
    onOpenConnectors: props.onOpenConnectors,
    // In the full surface the vault form lives in the sidebar; here it is a page.
    onPickObsidian: () => openPage("vault", true),
    writableProjects: list.writableProjects,
    notesPlace: list.notesPlace,
  });

  /*
    Start agent on a row: the task opens with its Delegate menu open, because the presets, the
    target workspace and the ticket's body all live on the task's own page.
  */
  const pendingDelegate = useRef<string | null>(null);
  const startAgent = useCallback(
    (task: TrackerTask) => {
      pendingDelegate.current = task.id;
      openTask(task.id);
    },
    [openTask],
  );
  const opened = detail.openTask;
  useEffect(() => {
    if (!opened || pendingDelegate.current !== selectedTaskId) return;
    pendingDelegate.current = null;
    const frame = requestAnimationFrame(() => {
      const menu = rootRef.current?.querySelector<HTMLDetailsElement>(".dock-detail details.tk-delegate");
      if (!menu) return;
      menu.open = true;
      menu.querySelector("summary")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, selectedTaskId]);

  const revealCanvasTask = canvasTasks?.reveal;
  const revealOnCanvas = useCallback((task: TrackerTask) => revealCanvasTask?.(task.id), [revealCanvasTask]);
  const onOpenRow = useCallback((task: TrackerTask) => openTask(task.id), [openTask]);
  const toggleFold = useCallback(
    (key: string) =>
      setFolded((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );

  const scope = taskScope({
    selection,
    projects: list.navProjects,
    totalCount: list.counts.total,
    activeCount: list.counts.active,
    presets: detail.delegation.presets,
    onSelect: selectView,
    onAddSource: sources.openAddSource,
    onEditPreset: detail.editPreset,
    onOpenPage: (next) => openPage(next),
  });
  const currentProject = typeof selection === "string" && selection !== "active" ? board.projectsById.get(selection) : undefined;

  /*
    Escape, one level at a time: an open sheet whose focus wandered, then the ticks, then selection
    mode. An Escape a menu inside already answered (`preventDefault`) stops here, so closing a menu
    never also closes the Dock.
  */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (event.defaultPrevented) {
        event.stopPropagation();
        return;
      }
      if (detail.closeOverlay() || sources.closeOverlay()) {
        event.stopPropagation();
        return;
      }
      if (bulk.picked.size > 0 || selecting) {
        event.stopPropagation();
        if (bulk.picked.size > 0) clearPicks();
        else setSelecting(false);
      }
      return;
    }
    if (selectedTaskId || page || isTypingTarget(event.target) || event.altKey) return;
    if (event.key.toLowerCase() === "a" && (event.metaKey || event.ctrlKey) && selecting) {
      event.preventDefault();
      bulk.pickAllVisible();
      return;
    }
    if (event.metaKey || event.ctrlKey) return;
    if (event.key === "/") {
      event.preventDefault();
      rootRef.current?.querySelector<HTMLInputElement>(".dock-find input")?.focus();
    } else if (event.key.toLowerCase() === "c") {
      event.preventDefault();
      sources.startNewTask();
    }
  };

  const selectedRow = selectedTaskId ? board.tasks.find((task) => task.id === selectedTaskId) : undefined;
  const selectedLive = selectedRow ? liveOf(selectedRow, activities) : null;
  const detailActions = selectedRow ? (
    <>
      {canvasTasks?.ids.has(selectedRow.id) ? (
        <button type="button" className="dock-tk-icon" title="Show on canvas" aria-label="Show on canvas" onClick={() => revealOnCanvas(selectedRow)}>
          <LocateFixed size={14} strokeWidth={1.9} aria-hidden />
        </button>
      ) : null}
      {selectedLive && selectedRow.cellId && agentJump?.has(selectedRow.cellId) ? (
        <button type="button" className="dock-tk-icon" title={agentJump.label} aria-label={agentJump.label} onClick={() => agentJump.show(selectedRow)}>
          <ArrowUpRight size={14} strokeWidth={1.9} aria-hidden />
        </button>
      ) : null}
    </>
  ) : null;

  const frameDetail: DockDetail | null = page
    ? {
        key: `page:${page}`,
        onBack: () => setPage(null),
        content: (
          <DockTasksManagePage
            page={page}
            vault={vault}
            vaultFormRequest={vaultFormRequest}
            projects={list.writableProjects}
            closedWorkspaceClient={props.closedWorkspaceClient}
            onMoved={board.refresh}
          />
        ),
      }
    : selectedTaskId
      ? { key: selectedTaskId, onBack: () => setSelectedTaskId(null), actions: detailActions, content: <div className="dock-tk-detail">{detail.panel}</div> }
      : null;

  const { visible, groups, filtering } = list;
  const body =
    groups.length === 0 && board.loading ? (
      <p className="dock-tk-loading" aria-busy="true">
        Reading tasks…
      </p>
    ) : groups.length === 0 ? (
      board.tasks.length === 0 ? (
        <DockEmpty
          icon={<ListTodo size={22} strokeWidth={1.6} />}
          title="No tasks yet"
          hint="Write one, or let an agent add it with the Lotus MCP tools."
          action={<DockPrimaryButton icon={<Plus size={14} strokeWidth={2} aria-hidden />} label="New task" onClick={sources.startNewTask} />}
        />
      ) : filtering || query || list.hideDone ? (
        <DockEmpty
          title="Nothing matches"
          hint={filtering ? "No task matches these filters." : "No open task matches."}
          action={
            <button
              type="button"
              className="dock-tk-text-button"
              onClick={() => {
                list.setRules([]);
                setQuery("");
              }}
            >
              Clear filters
            </button>
          }
        />
      ) : (
        <DockEmpty title="Nothing in this view yet" action={<button type="button" className="dock-tk-text-button" onClick={() => selectView(null)}>Show all tasks</button>} />
      )
    ) : (
      <DockTasksList
        groups={groups}
        board={board}
        activities={activities}
        keyOf={list.keyOf}
        selectedTaskId={selectedTaskId}
        withNotes={list.notes.size > 0 ? list.notesSet : undefined}
        notesKind={list.notesPlace?.source?.kind}
        agentJump={agentJump}
        onCanvasIds={canvasTasks?.ids}
        onRevealOnCanvas={revealOnCanvas}
        onMove={list.sort === "manual" ? list.moveRow : undefined}
        onOpen={onOpenRow}
        onStartAgent={startAgent}
        selecting={selecting || bulk.picked.size > 0}
        picked={bulk.picked}
        onTogglePick={bulk.togglePick}
        folded={folded}
        onToggleFold={toggleFold}
      />
    );

  return (
    <div ref={rootRef} className="dock-tasks tk-body" onKeyDown={onKeyDown}>
      <DockAppFrame
        title="Tasks"
        scope={<DockScope {...scope} />}
        actions={<DockPrimaryButton icon={<Plus size={14} strokeWidth={2} aria-hidden />} label="New task" onClick={sources.startNewTask} />}
        find={
          <DockFind
            value={query}
            onChange={setQuery}
            placeholder="Search tasks…  or type /"
            chips={taskFilterChips({ hideDone: list.hideDone, onShowDone: () => list.setHideDone(false), rules: list.rules, optionsFor: list.optionsFor, onRulesChange: list.setRules })}
            onArrowDown={() => focusFirstDockRow(rootRef.current?.querySelector(".dock-find") ?? null)}
            trailing={
              <>
                <DockTaskFilterMenu rules={list.rules} onRulesChange={list.setRules} properties={list.filterProperties} optionsFor={list.optionsFor} me={list.me} onSetMe={list.setMe} />
                <DockTaskViewMenu
                  sort={list.sort}
                  onSortChange={list.setSort}
                  hideDone={list.hideDone}
                  onHideDoneChange={list.setHideDone}
                  onRefresh={board.refresh}
                  selecting={selecting}
                  onSelectingChange={(next) => {
                    setSelecting(next);
                    if (!next) clearPicks();
                  }}
                  onFields={sources.remappable ? () => sources.remap(sources.remappable!.id) : undefined}
                  onRemoveSource={sources.removable ? sources.removeSource : undefined}
                  removeHint={
                    sources.removable?.source?.kind === "notion"
                      ? "Remove this Notion database from Tasks. Nothing changes in Notion."
                      : "Remove this repo from Tasks. Nothing changes on GitHub."
                  }
                />
              </>
            }
          />
        }
        detail={frameDetail}
        status={<DockStatus live={!board.loading && !board.error}>{statusLine(board, currentProject, visible.length, list.counts)}</DockStatus>}
      >
        {/* A source that is not healthy says so above its rows, which stay (SOURCES 06). */}
        {board.projects
          .filter((project) => project.source?.health?.banner && (selection === null || selection === project.id))
          .map((project) => (
            <SourceHealthBanner
              key={project.id}
              name={project.name}
              health={project.source!.health!}
              onRetry={board.refresh}
              onReconnect={props.onOpenConnectors}
              onRemap={() => sources.remap(project.id)}
            />
          ))}
        {board.error ? <p className="tk-error">{board.error}</p> : null}
        {detail.delegateError ? <p className="tk-error">{detail.delegateError}</p> : null}
        {body}
        {bulk.bar}
      </DockAppFrame>
      {sources.overlays}
      {detail.overlays}
      {bulk.toast(detail.trashedShowing)}
    </div>
  );
}

/** The status line: the source in view and how its sync is doing, else what the list holds. */
function statusLine(board: TrackerBoard, project: TrackerBoard["projects"][number] | undefined, shown: number, counts: { total: number; open: number; active: number }) {
  if (board.loading && board.tasks.length === 0) return "Reading tasks…";
  if (project?.source) return `${project.name} · ${project.source.health?.line ?? project.source.syncLine} · ${shown} shown`;
  const sources = board.projects.filter((p) => p.source);
  const trouble = sources.filter((p) => p.source?.health && (p.source.health.tone === "bad" || p.source.health.tone === "warn")).length;
  const parts = [`${shown} shown`, `${counts.open} open`, `${counts.active} running`];
  if (sources.length) parts.push(trouble ? `${trouble} of ${sources.length} sources need you` : `${sources.length} ${sources.length === 1 ? "source" : "sources"} synced`);
  return parts.join(" · ");
}
