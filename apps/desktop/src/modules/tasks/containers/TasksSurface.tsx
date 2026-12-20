"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelRight, PanelRightClose, Plus, X } from "lucide-react";
import "@/styles/tasks.css";
import { EmptyState } from "@/components/resource/resource-kit";
import { SourceHealthBanner } from "@/modules/tasks/components/SourceHealthBanner";
import { createTauriFactoryRunClient, type FactoryRef, type FactoryRunClient } from "@/modules/factory";
import type { GhAccount } from "@/modules/connectors/services/connectors-api";
import { createTauriGitHubIssuesClient, type GitHubIssuesClient } from "@/modules/tasks/services/github-issues-source";
import {
  createTauriNotionSourceClient,
  type NotionSourceClient,
} from "@/modules/tasks/services/notion-source";
import { useTaskListView } from "@/modules/tasks/hooks/useTaskListView";
import { useTaskDetail } from "@/modules/tasks/hooks/useTaskDetail";
import { useTaskBulk } from "@/modules/tasks/hooks/useTaskBulk";
import { useTaskSourceDialogs, type TasksVault } from "@/modules/tasks/hooks/useTaskSourceDialogs";
import type { TaskSpawner } from "@/modules/tasks/services/task-spawner";
import type { FindIssueCheckout } from "@/modules/tasks/hooks/useIssueCheckout";
import type { PaneActivityState } from "@/modules/workspace-shell/services/pane-activity";
import { TaskFilterBar } from "@/modules/tasks/components/TaskFilterBar";
import { TaskList, type TaskListProps } from "@/modules/tasks/components/TaskList";
import { TasksNavPanel } from "@/modules/tasks/components/TasksNavPanel";
import { ClosedWorkspaceTasks } from "@/modules/tasks/components/ClosedWorkspaceTasks";
import type { ClosedWorkspaceTaskClient } from "@/modules/tasks/services/closed-workspace-tasks";
import { SplitHandle } from "@/modules/workspace-shell/components/SplitHandle";
import { useElementSize } from "@/modules/workspace-shell/hooks/useElementSize";
import { clampSplitSize, computeSplitMax } from "@/modules/workspace-shell/services/split-sizing";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { TasksLayout } from "@/modules/tasks/services/tasks-layout";
import { capabilitiesOf, type TrackerTask } from "@/modules/tasks/types";

const NAV_DEFAULT = 260;
const NAV_MIN = 210;
const LIST_MIN = 380;

interface TasksSurfaceProps {
  /** The one board the whole window shares — the rail's count reads the same one. */
  board: TrackerBoard;
  /** What every pane in this window is doing, so `Active` is an observation and not a claim. */
  activities: ReadonlyMap<string, PaneActivityState>;
  /** The connected vault, resolved above so the board and this panel cannot disagree. */
  vault: TasksVault;
  /**
   * How to open a pane, published by Code mode. `null` before that mode has mounted — and
   * Delegate says so rather than failing when pressed.
   */
  spawner: TaskSpawner | null;
  /** Why this host cannot delegate yet, said when Delegate is pressed (the Canvas Dock, S4). */
  delegateUnavailable?: string;
  /**
   * The folder on screen beside Tasks (the canvas board's): a ticket is delegated to the workspace
   * in that folder unless another is picked, rather than to the rail's first.
   */
  defaultTargetFolder?: string | null;
  /** Tasks with a node on the canvas board beside the Dock, and showing that node (board 18). */
  canvasTasks?: { ids: ReadonlySet<string>; reveal: (taskId: string) => void };
  /** The live badge goes to the row's agent where this host can show its pane (LOT2-220). */
  agentJump?: TaskListProps["agentJump"];
  /** Opens on this task (the Canvas Dock's Needs-you row). Read once: remount to open another. */
  initialSelectedTaskId?: string | null;
  layout: TasksLayout;
  onLayoutChange: (patch: Partial<TasksLayout>) => void;
  onClose: () => void;
  /** Injected by tests; the Tauri one otherwise. */
  closedWorkspaceClient?: ClosedWorkspaceTaskClient;
  /** Injected by tests; the Tauri one otherwise. */
  notionClient?: NotionSourceClient;
  /** Injected by tests; the Tauri one otherwise. */
  githubClient?: Pick<GitHubIssuesClient, "listRepos" | "forget" | "readIssue">;
  /** Injected by tests; the Tauri one otherwise. */
  factoryClient?: FactoryRunClient;
  /** Injected by tests; gh's logins otherwise. */
  ghAccounts?: GhAccount[] | null;
  /** Injected by tests; the Tauri one otherwise. Finds a GitHub issue's checkout. */
  findCheckout?: FindIssueCheckout;
  /** Opens Connectors, where a source that lost its token is connected again. */
  onOpenConnectors?: () => void;
  /** Opens the Factory on one issue's run. */
  onOpenFactoryRun?: (repo: string, issue: FactoryRef, tab?: "chief") => void;
}

/**
 * Tasks: the tracker, opened from the rail rather than from the mode switcher.
 *
 * That placement is `bb`'s and it is the point of this arrangement: Tasks is not a fourth kind of
 * workspace, it is a panel you step into and back out of, and the mode underneath keeps running
 * while you are in it. Its own navigation — All tasks, Active, the projects — sits on the RIGHT,
 * again as bb does, because the left column already belongs to the window.
 */
export function TasksSurface({
  board,
  activities,
  vault,
  spawner,
  delegateUnavailable,
  defaultTargetFolder = null,
  initialSelectedTaskId = null,
  canvasTasks,
  agentJump,
  layout,
  onLayoutChange,
  onClose,
  closedWorkspaceClient,
  notionClient,
  githubClient,
  factoryClient,
  onOpenFactoryRun,
  ghAccounts: ghAccountsOverride,
  onOpenConnectors,
  findCheckout,
}: TasksSurfaceProps) {
  const [bodyRef, body] = useElementSize<HTMLDivElement>();
  // One identity for the memoised rows: the Dock passes a fresh object each render.
  const revealCanvasTask = canvasTasks?.reveal;
  const revealOnCanvas = useCallback((task: TrackerTask) => revealCanvasTask?.(task.id), [revealCanvasTask]);

  const navMax = computeSplitMax(body.width, LIST_MIN, NAV_MIN);
  const navSize = clampSplitSize(layout.taskNavWidth ?? NAV_DEFAULT, { min: NAV_MIN, max: navMax });
  const navVisible = layout.taskNavVisible ?? true;
  const [selection, setSelection] = useState<string | null | "active">(null);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialSelectedTaskId);
  /** The keyboard cursor (J/K): the row Enter, S, P and X act on. Stays where a closed task was. */
  const [cursorId, setCursorId] = useState<string | null>(initialSelectedTaskId);
  /** Folded sections, keyed `projectId:status`. shortcut: not persisted, resets on reopen; move to layout prefs if asked. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const notion = useMemo(() => notionClient ?? createTauriNotionSourceClient(), [notionClient]);
  const github = useMemo(() => githubClient ?? createTauriGitHubIssuesClient(), [githubClient]);
  const factoryRuns = useMemo(() => factoryClient ?? createTauriFactoryRunClient(), [factoryClient]);
  const list = useTaskListView({ board, activities, layout, onLayoutChange, selection, query });
  const { hideDone, rules, setRules, me, sort, setSort, keyOf, writableProjects, notes, notesSet, notesPlace, visible, filterProperties, optionsFor, filtering, groups, counts, navProjects, moveRow } = list;
  const detail = useTaskDetail({
    board,
    sources: vault.sources,
    spawner,
    delegateUnavailable,
    defaultTargetFolder,
    selectedTaskId,
    setSelectedTaskId,
    drawnIds: list.drawnIds,
    onClose,
    barTrailing: <NavToggle visible={navVisible} onToggle={() => onLayoutChange({ taskNavVisible: !navVisible })} />,
    notion,
    github,
    factoryRuns,
    findCheckout,
    onOpenFactoryRun,
    keyOf,
    vocabularyOf: list.vocabularyOf,
    notes,
    notesPlace,
  });
  const { delegation, delegateError } = detail;
  const setPresetEditor = detail.editPreset;
  /** Rows the eye can see: drawn, and not inside a folded section. What J/K and Shift-tick walk. */
  const shownIds = useMemo(
    () =>
      groups.flatMap((group) =>
        group.sections
          .filter((section) => !collapsed.has(`${group.project.id}:${section.status}`))
          .flatMap((section) => section.tasks.map((row) => row.id)),
      ),
    [collapsed, groups],
  );
  const bulk = useTaskBulk(board, shownIds);
  const { picked, pickable, togglePick, pickAllVisible } = bulk;
  const clearPicks = bulk.clearPicks;
  /** Bumped to open the vault's folder form in the nav, after Obsidian was picked. */
  const [vaultFormRequest, setVaultFormRequest] = useState(0);
  /*
    Picking a view in the sidebar is asking to SEE that view. With a task open, changing only the
    filter left the task on screen and the click looked dead — so a pick also closes the task.
  */
  const selectView = useCallback((next: string | null | "active") => {
    // Each view keeps its own filters, so nothing chosen in one can empty another.
    setSelection(next);
    setSelectedTaskId(null);
    // Ticks are about rows in view: carried into another view they would act on rows unseen.
    clearPicks();
  }, [clearPicks]);
  const sources = useTaskSourceDialogs({
    board,
    vault,
    notion,
    github,
    ghAccountsOverride,
    selection,
    selectView,
    setSelectedTaskId,
    onOpenConnectors,
    onPickObsidian: () => {
      // The nav must be showing for the form to open in it.
      if (!navVisible) onLayoutChange({ taskNavVisible: true });
      setVaultFormRequest((value) => value + 1);
    },
    writableProjects,
    notesPlace,
  });
  const startNewTask = sources.startNewTask;


  /* ── The list's keyboard, ticks and folds (Tasks revamp D4, D6, D8) ─────────────────────── */

  const collapsedIn = useCallback(
    (projectId: string) =>
      new Set([...collapsed].filter((key) => key.startsWith(`${projectId}:`)).map((key) => key.slice(projectId.length + 1))),
    [collapsed],
  );
  const toggleSection = (projectId: string, status: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      const key = `${projectId}:${status}`;
      if (!next.delete(key)) next.add(key);
      return next;
    });

  /*
    J/K move the cursor, Enter opens it, S/P open its status/priority menu, X ticks it, C writes a
    new task, ⌘A ticks every row in view. With ticks, S/P open the bulk bar's menus instead and
    Escape clears the ticks before it does anything else. Only while the list is on screen, and
    never while a dialog or a text field has the keys. A ref, so the handler reads this render.
  */
  const listKeys = useRef<(event: KeyboardEvent) => void>(() => {});
  const onListKey = (event: KeyboardEvent) => {
    if (selectedTaskId || event.defaultPrevented || isTypingTarget(event.target)) return;
    if (document.querySelector("[aria-modal='true']")) return;
    if (event.altKey || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() !== "a")) return;
    const openMenu = (scope: string, kind: string) => {
      const details = document.querySelector<HTMLDetailsElement>(`${scope} details[data-kind="${kind}"]`);
      if (!details) return false;
      details.open = true;
      return true;
    };
    const cursorRow = cursorId ? `.tk-row[data-task-id="${CSS.escape(cursorId)}"]` : null;
    const key = event.key.toLowerCase();
    if (event.key === "Escape" && picked.size > 0) {
      event.preventDefault();
      clearPicks();
      return;
    }
    if (key === "a" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      pickAllVisible();
      return;
    }
    if (key === "j" || key === "k") {
      if (shownIds.length === 0) return;
      event.preventDefault();
      const at = cursorId ? shownIds.indexOf(cursorId) : -1;
      const next = at === -1 ? 0 : Math.max(0, Math.min(shownIds.length - 1, at + (key === "j" ? 1 : -1)));
      setCursorId(shownIds[next]);
      document
        .querySelector(`.tk-row[data-task-id="${CSS.escape(shownIds[next])}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (key === "c") {
      event.preventDefault();
      startNewTask();
      return;
    }
    if (key === "s" || key === "p") {
      const kind = key === "s" ? "status" : "priority";
      const opened = picked.size > 0 ? openMenu(".tk-bulk", kind) : cursorRow ? openMenu(cursorRow, kind) : false;
      if (opened) event.preventDefault();
      return;
    }
    if (!cursorId || !shownIds.includes(cursorId)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      setSelectedTaskId(cursorId);
      return;
    }
    if (key === "x" && pickable(cursorId)) {
      event.preventDefault();
      const task = board.tasks.find((row) => row.id === cursorId);
      if (task) togglePick(task, event.shiftKey);
    }
  };
  // Published after each commit, so the handler reads the render the user is looking at.
  useEffect(() => {
    listKeys.current = onListKey;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => listKeys.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);


  /*
    Escape steps back ONE level: out of a task first, and only out of the tracker when no task is
    open. Closing the whole panel from inside a task would throw away two steps for one key, and
    the way back into that task is another two.
  */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // `/` finds, as it does in most trackers — unless the key is being typed into something.
      if (event.key === "/" && !isTypingTarget(event.target) && searchRef.current) {
        event.preventDefault();
        searchRef.current.focus();
        return;
      }
      if (event.key !== "Escape") return;
      // Already answered by something inside — a rename it cancelled, a menu it closed. One key,
      // one step: stepping the tracker back as well would throw away the level that was left.
      if (event.defaultPrevented) return;
      // An open modal is the innermost level. Its own handler normally catches Escape first; this
      // covers focus that has wandered outside it (a click on the backdrop's edge, say).
      if (detail.closeOverlay()) return;
      if (sources.closeOverlay()) return;
      if (selectedTaskId) {
        setSelectedTaskId(null);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detail, onClose, selectedTaskId, sources]);




  const heading =
    selection === null
      ? "All tasks"
      : selection === "active"
        ? "Running agents"
        : board.projectsById.get(selection)?.name ?? "Project";

  return (
    <div className="ws-body tk-body" ref={bodyRef}>
      <div className="ws-column tk-column">
        {selectedTaskId ? (
          detail.panel
        ) : (
        <>
        <header className="tk-head">
          <h1 className="tk-head-title">{heading}</h1>
          <span className="tk-head-count" aria-label={`${visible.length} ${visible.length === 1 ? "task" : "tasks"}`}>
            {visible.length}
          </span>
          {/* The view's tools sit in the title row (D3): one band of chrome, not two. */}
          <TaskFilterBar
            rules={rules}
            onRulesChange={setRules}
            properties={filterProperties}
            optionsFor={optionsFor}
            me={me}
            onSetMe={(next) => onLayoutChange({ taskMe: next })}
            sort={sort}
            onSortChange={setSort}
            query={query}
            onQueryChange={setQuery}
            searchRef={searchRef}
            hideDone={hideDone}
            onHideDoneChange={(next) => onLayoutChange({ taskHideDone: next })}
            onRefresh={board.refresh}
          />
          {sources.removable ? (
            <button
              type="button"
              className="tk-button"
              onClick={sources.removeSource}
              title={
                sources.removable.source?.kind === "notion"
                  ? "Remove this Notion database from Tasks. Nothing changes in Notion."
                  : "Remove this repo from Tasks. Nothing changes on GitHub."
              }
            >
              Remove source
            </button>
          ) : null}
          {sources.remappable ? (
            <button
              type="button"
              className="tk-button"
              onClick={() => sources.remap(sources.remappable!.id)}
              title="Choose which Notion property is which ticket field"
            >
              Fields
            </button>
          ) : null}
          <button
            type="button"
            className="tk-new"
            onClick={startNewTask}
            aria-haspopup="dialog"
            title="New task (C)"
          >
            <Plus size={14} strokeWidth={2} />
            New task
          </button>
          <button type="button" className="ws-chrome-button" onClick={onClose} aria-label="Close tasks" title="Close (Esc)">
            <X size={15} strokeWidth={1.75} />
          </button>
          <NavToggle visible={navVisible} onToggle={() => onLayoutChange({ taskNavVisible: !navVisible })} />
        </header>

        {/* A source that is not healthy says so above its rows, which stay (SOURCES 06). Only the
            sources in view: a banner about a board you are not looking at is noise. */}
        {board.projects
          .filter((project) => project.source?.health?.banner && (selection === null || selection === project.id))
          .map((project) => (
            <SourceHealthBanner
              key={project.id}
              name={project.name}
              health={project.source!.health!}
              onRetry={board.refresh}
              onReconnect={onOpenConnectors}
              onRemap={() => sources.remap(project.id)}
            />
          ))}
        {board.error ? <p className="tk-error">{board.error}</p> : null}
        {delegateError ? <p className="tk-error">{delegateError}</p> : null}

        <div className="tk-scroll">
          {groups.length === 0 && board.loading ? (
            <TaskRowsSkeleton />
          ) : groups.length === 0 ? (
            // One sentence and one way out (S6): what is empty, and the press that changes it.
            <div className="tk-empty-band">
              {board.tasks.length === 0 ? (
                <EmptyState action={<button type="button" className="rs-button rs-button--primary" onClick={startNewTask}>New task</button>}>
                  No tasks yet. Write one, or let an agent add it with the Lotus MCP tools.
                </EmptyState>
              ) : filtering ? (
                <EmptyState action={<button type="button" className="rs-button" onClick={() => setRules([])}>Clear filters</button>}>
                  Nothing matches these filters.
                </EmptyState>
              ) : (
                <EmptyState action={<button type="button" className="rs-button" onClick={() => selectView(null)}>Show all tasks</button>}>
                  Nothing in this view yet.
                </EmptyState>
              )}
            </div>
          ) : (
            groups.map((group) => (
              <section key={group.project.id} className="tk-project">
                {/* Named only when there is more than one group to tell apart. Inside a single
                    project the heading would restate the title already above the list. */}
                {groups.length > 1 ? (
                  <header className="tk-project-head">
                    <span className="tk-project-name">{group.project.name}</span>
                    <span className="tk-project-count">{group.total}</span>
                  </header>
                ) : null}
                <TaskList
                  sections={group.sections}
                  vocabulary={group.project.vocabulary}
                  projectsById={board.projectsById}
                  keyOf={keyOf}
                  selectedTaskId={selectedTaskId}
                  withNotes={notes.size > 0 ? notesSet : undefined}
                  notesKind={notesPlace?.source?.kind}
                  onSelect={(task) => {
                    setCursorId(task.id);
                    setSelectedTaskId(task.id);
                  }}
                  /* Absent for a vault: `TaskList` reads that as a read-only list and draws the
                     marks without offering to change them. The board refuses the write too. */
                  onEdit={capabilitiesOf(group.project).editRows ? board.editTask : undefined}
                  activities={activities}
                  agentJump={agentJump}
                  onCanvasIds={canvasTasks?.ids}
                  onRevealOnCanvas={revealOnCanvas}
                  /* Only in Manual, and only where rows can be written: in any other sort the
                     order is computed, and a vault's rows are not Lotus's to reorder. */
                  onMove={sort === "manual" && capabilitiesOf(group.project).reorder ? moveRow : undefined}
                  empty={null}
                  cursorId={cursorId}
                  pickedIds={picked}
                  onTogglePick={capabilitiesOf(group.project).editRows ? togglePick : undefined}
                  collapsed={collapsedIn(group.project.id)}
                  onToggleSection={(status) => toggleSection(group.project.id, status)}
                />
              </section>
            ))
          )}
        </div>
        {bulk.bar}
        </>
        )}
      </div>

      {navVisible ? (
      <>
      <SplitHandle
        orientation="vertical"
        /* The nav is the pane AFTER this seam: pulling left, into the list, widens it. */
        sizes="after"
        size={navSize}
        min={NAV_MIN}
        max={navMax}
        defaultSize={NAV_DEFAULT}
        label="Resize tasks navigation"
        onResize={(next) => onLayoutChange({ taskNavWidth: next })}
      />
      <div className="ws-pane-slot" style={{ width: navSize }}>
        <TasksNavPanel
          projects={navProjects}
          vaultPath={vault.path}
          onConnectVault={(path) => vault.connect(path)}
          onDisconnectVault={vault.disconnect}
          onAddSource={sources.openAddSource}
          vaultFormRequest={vaultFormRequest}
          totalCount={counts.total}
          activeCount={counts.active}
          selection={selection}
          onSelect={selectView}
          presets={delegation.presets}
          onEditPreset={setPresetEditor}
          onNewPreset={() => setPresetEditor("new")}
          recovery={
            <ClosedWorkspaceTasks
              projects={writableProjects}
              client={closedWorkspaceClient}
              onMoved={board.refresh}
            />
          }
        />
      </div>
      </>
      ) : null}

      {bulk.toast(detail.trashedShowing)}


      {sources.overlays}
      {detail.overlays}
    </div>
  );
}

/** The sidebar toggle at the right of the title row and of every open task's bar. */
function NavToggle({ visible, onToggle }: { visible: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="ws-chrome-button"
      onClick={onToggle}
      aria-label={visible ? "Hide sidebar" : "Show sidebar"}
      aria-pressed={visible}
      title={visible ? "Hide sidebar" : "Show sidebar"}
    >
      {visible ? <PanelRightClose size={15} strokeWidth={1.75} /> : <PanelRight size={15} strokeWidth={1.75} />}
    </button>
  );
}

/** Is this key landing in something that takes text — where `/` is a character, not a command? */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/** Rows in the list's own shape while the board is read, so the list does not jump when it lands. */
const SKELETON_TITLE_WIDTHS = ["62%", "48%", "71%", "55%", "40%", "66%"];
function TaskRowsSkeleton() {
  return (
    <ul className="tk-skel-rows" aria-label="Reading tasks" aria-busy="true">
      {SKELETON_TITLE_WIDTHS.map((width, index) => (
        <li key={index} className="tk-row tk-row--skeleton">
          <span className="rs-skel tk-skel-key" />
          <span className="rs-skel tk-skel-title" style={{ width }} />
        </li>
      ))}
    </ul>
  );
}
