"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Home, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { useDockedOccluder } from "../hooks/useDockedOccluder";
import { machineFromLocation } from "../services/machine";
import { agentNamed, agentToLandOn, type ProjectActivity, type ProjectAgent } from "../services/project-activity";
import { CLOSE_PROJECT_WARNING, lastUsedAt, orderProjects, shortAge } from "../services/project-order";
import { projectDisplayName } from "../services/recent-projects";
import { CanvasProjectHead } from "./CanvasProjectHead";

/** A control portalled into the panel from another component carries this to close the panel on click. */
export const PROJECT_PANEL_DISMISS_ATTR = "data-project-panel-dismiss";

const LISTBOX_ID = "canvas-project-listbox";
const optionId = (projectId: string) => `canvas-project-option-${projectId}`;

export interface CanvasProjectPanelProps {
  projects: CodeCanvasProjectMeta[];
  activeProjectId: string | null;
  /** $HOME, to print the active project's path as "~/…". */
  home?: string | null;
  /** With a node id: open the project on that agent. */
  onSelectProject: (projectId: string, nodeId?: string) => void;
  onOpenCanvases: () => void;
  onNewProject: () => void;
  onCloseProject: (projectId?: string) => void;
  onRenameProject?: (projectId: string, alias: string | null) => void;
  onCopyProjectPath?: (projectId: string) => void;
  onOpenSettings?: () => void;
  showHome?: boolean;
  extraRowsSlot?: (el: HTMLElement | null) => void;
  /** What the agents of each project do (useProjectActivities). */
  activities: ReadonlyMap<string, ProjectActivity>;
  placement: "down" | "up";
  /** `refocus`: put focus back on the trigger (the panel was dismissed, not used). */
  onDismiss: (refocus?: boolean) => void;
}

/** One agent by name ("Nia needs you"), several by number. */
const say = (agents: readonly ProjectAgent[], one: string, many = one) =>
  agents.length === 1 && agents[0].name ? `${agents[0].name} ${one}` : `${agents.length} ${agents.length === 1 ? one : many}`;

/** The words beside a project: what its agents need or do, else how long ago it was used. */
function statusOf(project: CodeCanvasProjectMeta, activity: ProjectActivity | undefined, now: number) {
  if (activity?.needsYou.length) return { tone: "needs-you", text: activity.needsYou.length === 1 && !activity.needsYou[0].name ? "Needs you" : say(activity.needsYou, "needs you", "need you") };
  if (activity?.finished.length) return { tone: "finished", text: say(activity.finished, "finished") };
  if (activity?.working.length) return { tone: "working", text: say(activity.working, "working") };
  return { tone: "idle", text: shortAge(lastUsedAt(project), now) };
}

/**
 * The open project menu (mockups/canvas-project-switcher-v3.html): the active project and its tools on
 * top, the other projects in the middle, the rest at the foot. Only the list scrolls.
 *
 * Projects with something going on come first, then the last used. That order is taken once, when the
 * menu opens: a status may change under the pointer, a row may not move.
 *
 * Focus stays in the search field, which drives the list (combobox + listbox). Mounted only while open.
 */
export function CanvasProjectPanel({
  projects, activeProjectId, home = null, onSelectProject, onOpenCanvases, onNewProject, onCloseProject,
  onRenameProject, onCopyProjectPath, onOpenSettings, showHome, extraRowsSlot, activities, placement, onDismiss,
}: CanvasProjectPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // The panel floats over the canvas, where a browser node's native child WebView paints above the
  // DOM. As a docked occluder the browser clips its bounds around it and stays live (no "Paused").
  //   • edge: a full-edge cut is deterministic; a corner rect's cut is ambiguous.
  //   • force: apply even past the area-fraction cap, or a large browser would cover the panel.
  useDockedOccluder(panelRef, true, { force: true, edge: placement === "up" ? "bottom" : "top" });

  const [openedAt] = useState(() => Date.now());
  const [order] = useState(() => orderProjects(projects, activities, openedAt));
  const [showOlder, setShowOlder] = useState(false);

  const active = projects.find((project) => project.id === activeProjectId) ?? null;
  const others = new Map(projects.filter((project) => project.id !== activeProjectId).map((project) => [project.id, project]));
  const pick = (ids: readonly string[]) => ids.flatMap((id) => others.get(id) ?? []);
  const live = pick(order.live);
  const recent = pick(order.recent);
  const older = pick(order.older);
  const needle = query.trim().toLowerCase();
  const nameHit = (project: CodeCanvasProjectMeta) => {
    const machine = machineFromLocation(project.location);
    return `${projectDisplayName(project)} ${project.rootDir} ${machine?.label ?? machine?.host ?? ""}`.toLowerCase().includes(needle);
  };
  const agentHit = (project: CodeCanvasProjectMeta) => agentNamed(activities.get(project.id), needle);
  // Nothing newer to show: folding would leave an empty list with a button under it.
  const folded = !needle && !showOlder && live.length + recent.length > 0 ? older.length : 0;
  const listed = [...live, ...recent, ...(folded ? [] : older)];
  const shown = needle ? listed.filter((project) => nameHit(project) || agentHit(project)) : listed;
  const cursor = Math.min(at, shown.length - 1);
  const current = shown[cursor];

  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);

  // Memory is a React child of another component, so its click is seen natively.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // Deferred, never in the same click: a real click runs a microtask checkpoint after this native
    // listener, React would flush the close, and the control's own onClick would then never run.
    let timer: number | undefined;
    const close = (event: MouseEvent) => {
      if ((event.target as Element).closest(`[${PROJECT_PANEL_DISMISS_ATTR}]`)) timer = window.setTimeout(() => onDismiss(), 0);
    };
    panel.addEventListener("click", close);
    return () => {
      panel.removeEventListener("click", close);
      window.clearTimeout(timer);
    };
  }, [onDismiss]);

  const focusSearch = () => inputRef.current?.focus({ preventScroll: true });
  const run = (action: () => void) => {
    onDismiss();
    action();
  };
  const openProject = (project: CodeCanvasProjectMeta) => {
    const activity = activities.get(project.id);
    const nodeId = (needle && !nameHit(project) ? agentHit(project)?.nodeId : undefined) ?? agentToLandOn(activity);
    run(() => (nodeId ? onSelectProject(project.id, nodeId) : onSelectProject(project.id)));
  };
  const cancelConfirm = () => {
    setConfirmId(null);
    focusSearch();
  };
  const confirmClose = (projectId: string) => {
    if (projectId === activeProjectId) return run(() => onCloseProject(projectId));
    // Another project: the panel stays open, so several can be closed in one visit.
    onCloseProject(projectId);
    cancelConfirm();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    // Handled here: the same Escape must not also leave the focused Space behind the panel.
    event.stopPropagation();
    if (confirmId) cancelConfirm();
    else onDismiss(true);
  };
  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (shown.length === 0) return;
      const next = (cursor + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
      setAt(next);
      listRef.current?.querySelectorAll(".canvas-project-row")[next]?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      openProject(current);
    }
  };

  const confirmBox = (project: CodeCanvasProjectMeta) => (
    <div className="canvas-project-confirm" role="group" aria-label={`Close ${projectDisplayName(project)}?`}>
      <strong>Close {projectDisplayName(project)}?</strong>
      <p>{CLOSE_PROJECT_WARNING}</p>
      <div>
        <button type="button" className="canvas-project-btn" autoFocus onClick={cancelConfirm}>Keep</button>
        <button type="button" className="canvas-project-btn canvas-project-btn--danger" onClick={() => confirmClose(project.id)}>
          Close project
        </button>
      </div>
    </div>
  );

  return (
    <div
      ref={panelRef}
      className={`canvas-project-dropdown canvas-project-panel${placement === "up" ? " canvas-project-dropdown--up" : ""}`}
      role="dialog"
      aria-label="Projects"
      onKeyDown={onKeyDown}
    >
      {active && confirmId === active.id ? (
        <div className="canvas-project-head">{confirmBox(active)}</div>
      ) : active || onOpenSettings || extraRowsSlot ? (
        <CanvasProjectHead
          project={active}
          home={home}
          onRename={onRenameProject}
          onCopyPath={onCopyProjectPath}
          onClose={setConfirmId}
          onDone={focusSearch}
          tools={
            <>
              {extraRowsSlot ? <div ref={extraRowsSlot} className="canvas-project-slot" /> : null}
              {onOpenSettings ? (
                <button type="button" className="canvas-project-tool" aria-label="Canvas settings" title="Canvas settings" onClick={() => run(onOpenSettings)}>
                  <SlidersHorizontal size={15} strokeWidth={1.9} aria-hidden />
                </button>
              ) : null}
            </>
          }
        />
      ) : null}

      <label className="canvas-project-find">
        <Search size={14} strokeWidth={1.9} aria-hidden />
        <input
          ref={inputRef}
          value={query}
          placeholder="Switch project or find an agent"
          aria-label="Find a project or an agent"
          role="combobox"
          aria-expanded
          aria-controls={LISTBOX_ID}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(current.id) : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setAt(0);
            setConfirmId(null);
          }}
          onKeyDown={onSearchKeyDown}
        />
      </label>

      {shown.length > 0 ? (
        <div ref={listRef} className="canvas-project-list">
          <div id={LISTBOX_ID} role="listbox" aria-label="Other projects">
            {shown.map((project, index) => {
              if (confirmId === project.id) return <div key={project.id} role="presentation">{confirmBox(project)}</div>;
              const machine = machineFromLocation(project.location);
              const machineName = machine ? machine.label ?? machine.host : null;
              const status = statusOf(project, activities.get(project.id), openedAt);
              const found = needle && !nameHit(project) ? agentHit(project) : undefined;
              const words = found ? `Go to ${found.name}` : status.text;
              const name = projectDisplayName(project);
              return (
                <div
                  key={project.id}
                  className="canvas-project-row"
                  role="presentation"
                  data-at={index === cursor || undefined}
                  data-first-quiet={(!needle && index > 0 && index === live.length) || undefined}
                  onPointerMove={() => { if (index !== cursor) setAt(index); }}
                >
                  <button
                    type="button"
                    id={optionId(project.id)}
                    role="option"
                    aria-selected={index === cursor}
                    tabIndex={-1}
                    className="canvas-project-row-main"
                    aria-label={[name, machineName, words].filter(Boolean).join(", ")}
                    title={project.rootDir}
                    onClick={() => openProject(project)}
                  >
                    <i className="canvas-project-dot" data-tone={status.tone} aria-hidden />
                    <span className="canvas-project-row-name">{name}</span>
                    {machineName ? <span className="canvas-project-row-machine">{machineName}</span> : null}
                    {words ? <span className="canvas-project-row-status" data-tone={found ? undefined : status.tone}>{words}</span> : null}
                  </button>
                  {/* Tab from the search field reaches the highlighted row's button only. */}
                  <button
                    type="button"
                    className="canvas-project-row-close"
                    tabIndex={index === cursor ? 0 : -1}
                    aria-label={`Close ${name}`}
                    title="Close project"
                    onClick={() => setConfirmId(project.id)}
                  >
                    <X size={13} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
          {folded ? (
            <button type="button" className="canvas-project-older" onClick={() => { setShowOlder(true); focusSearch(); }}>
              {folded} older {folded === 1 ? "project" : "projects"}
            </button>
          ) : null}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="canvas-project-none">{needle ? `No project or agent matches “${query.trim()}”` : "No other projects open"}</p>
      ) : null}

      <div className="canvas-project-foot">
        <button type="button" className="canvas-project-btn" onClick={() => run(onNewProject)}>
          <Plus size={14} strokeWidth={2} aria-hidden />
          <span>New project</span>
        </button>
        <button type="button" className="canvas-project-btn" onClick={() => run(onOpenCanvases)}>All projects</button>
        {showHome ? (
          <Link href="/" className="canvas-project-btn canvas-project-btn--icon" aria-label="Lotus Home" title="Lotus Home">
            <Home size={14} strokeWidth={1.9} aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
