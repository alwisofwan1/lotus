"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import Link from "next/link";
import { Home, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { useDockedOccluder } from "../hooks/useDockedOccluder";
import { agentTurnRegistry } from "../services/agent-turn-registry";
import { machineFromLocation } from "../services/machine";
import { livePaneIds, projectActivities, type ProjectActivity } from "../services/project-activity";
import { projectDisplayName, tildify } from "../services/recent-projects";

/** A control portalled into the panel from another component carries this to close the panel on click. */
export const PROJECT_PANEL_DISMISS_ATTR = "data-project-panel-dismiss";

const LISTBOX_ID = "canvas-project-listbox";
const optionId = (projectId: string) => `canvas-project-option-${projectId}`;

export interface CanvasProjectPanelProps {
  projects: CodeCanvasProjectMeta[];
  activeProjectId: string | null;
  /** $HOME, to print the active project's path as "~/…". */
  home?: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenCanvases: () => void;
  onNewProject: () => void;
  onCloseProject: (projectId?: string) => void;
  onOpenSettings?: () => void;
  showHome?: boolean;
  extraRowsSlot?: (el: HTMLElement | null) => void;
  placement: "down" | "up";
  /** `refocus`: put focus back on the trigger (the panel was dismissed, not used). */
  onDismiss: (refocus?: boolean) => void;
}

/** The words beside a project: what its agents need or do, then the machine it lives on. */
function statusOf(project: CodeCanvasProjectMeta, activity: ProjectActivity | undefined) {
  const machine = machineFromLocation(project.location);
  const doing = activity?.needsYou ? "Needs you" : activity?.working ? `${activity.working} working` : null;
  return {
    tone: activity?.needsYou ? "needs-you" : activity?.working ? "working" : "idle",
    text: [doing, machine ? machine.label ?? machine.host : null].filter(Boolean).join(" · "),
  };
}

/**
 * The open project menu (mockups/canvas-project-dropdown.html): the active project and its tools on
 * top, the other projects in the middle, the rest at the foot. Only the list scrolls.
 *
 * Focus stays in the search field, which drives the list (combobox + listbox). Mounted only while open.
 */
export function CanvasProjectPanel({
  projects, activeProjectId, home = null, onSelectProject, onOpenCanvases, onNewProject, onCloseProject,
  onOpenSettings, showHome, extraRowsSlot, placement, onDismiss,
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

  const turnVersion = useSyncExternalStore(agentTurnRegistry.subscribe, agentTurnRegistry.version, () => 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry reports through its version
  const activities = useMemo(() => projectActivities(livePaneIds(), Date.now()), [turnVersion]);

  const active = projects.find((project) => project.id === activeProjectId) ?? null;
  const others = projects.filter((project) => project.id !== activeProjectId);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? others.filter((project) => `${projectDisplayName(project)} ${project.rootDir}`.toLowerCase().includes(needle))
    : others;
  const cursor = Math.min(at, shown.length - 1);
  const current = shown[cursor];

  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);

  // Memory and Sessions are React children of another component, so their click is seen natively.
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

  const run = (action: () => void) => {
    onDismiss();
    action();
  };
  const cancelConfirm = () => {
    setConfirmId(null);
    inputRef.current?.focus({ preventScroll: true });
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
      listRef.current?.children[next]?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      run(() => onSelectProject(current.id));
    }
  };

  const confirmBox = (project: CodeCanvasProjectMeta) => (
    <div className="canvas-project-confirm" role="group" aria-label={`Close ${projectDisplayName(project)}?`}>
      <strong>Close {projectDisplayName(project)}?</strong>
      <p>This stops its agents and deletes its canvas layout and notes. The folder stays on disk.</p>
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
      {active || onOpenSettings || extraRowsSlot ? (
        <div className="canvas-project-here">
          {active && confirmId === active.id ? confirmBox(active) : active ? (
            <div className="canvas-project-now">
              <span title={active.rootDir}>{machineFromLocation(active.location) ? active.rootDir : tildify(active.rootDir, home)}</span>
              <button type="button" className="canvas-project-btn" aria-label={`Close ${projectDisplayName(active)}`} onClick={() => setConfirmId(active.id)}>
                Close
              </button>
            </div>
          ) : null}
          <div className="canvas-project-tools">
            {extraRowsSlot ? <div ref={extraRowsSlot} className="canvas-project-slot" /> : null}
            {onOpenSettings ? (
              <button type="button" className="canvas-project-tool" aria-label="Canvas settings" onClick={() => run(onOpenSettings)}>
                <SlidersHorizontal size={14} strokeWidth={1.9} aria-hidden />
                <span>Settings</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <label className="canvas-project-find">
        <Search size={14} strokeWidth={1.9} aria-hidden />
        <input
          ref={inputRef}
          value={query}
          placeholder="Switch project"
          aria-label="Find a project"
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

      <div ref={listRef} id={LISTBOX_ID} className="canvas-project-list" role="listbox" aria-label="Other projects">
        {shown.map((project, index) => {
          if (confirmId === project.id) return <div key={project.id} role="presentation">{confirmBox(project)}</div>;
          const status = statusOf(project, activities.get(project.id));
          const name = projectDisplayName(project);
          return (
            <div
              key={project.id}
              className="canvas-project-row"
              role="presentation"
              data-at={index === cursor || undefined}
              onPointerMove={() => { if (index !== cursor) setAt(index); }}
            >
              <button
                type="button"
                id={optionId(project.id)}
                role="option"
                aria-selected={index === cursor}
                tabIndex={-1}
                className="canvas-project-row-main"
                aria-label={[name, status.text].filter(Boolean).join(", ")}
                title={project.rootDir}
                onClick={() => run(() => onSelectProject(project.id))}
              >
                <i className="canvas-project-dot" data-tone={status.tone} aria-hidden />
                <span className="canvas-project-row-name">{name}</span>
                {status.text ? <span className="canvas-project-row-status" data-tone={status.tone}>{status.text}</span> : null}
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
      {shown.length === 0 ? (
        <p className="canvas-project-none">{needle ? `No project matches “${query.trim()}”` : "No other projects open"}</p>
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
