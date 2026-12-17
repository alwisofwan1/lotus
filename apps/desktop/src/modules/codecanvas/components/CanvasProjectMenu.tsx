"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Folder, Home, LayoutGrid, LogOut, Plus, Settings } from "lucide-react";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { useDockedOccluder } from "../hooks/useDockedOccluder";
import { headTrimProjectName } from "../services/project-label";

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

function displayNameFor(project: Pick<CodeCanvasProjectMeta, "alias" | "rootDir">): string {
  return project.alias?.trim() || basename(project.rootDir);
}

interface Props {
  projects: CodeCanvasProjectMeta[];
  activeProjectId: string | null;
  /** Fallback label (the resolved project path) used when no project matches activeProjectId. */
  fallbackName?: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenCanvases: () => void;
  onNewProject: () => void;
  onCloseProject: () => void;
  /** Shows a neutral boot/open label while project metadata is still being restored. */
  restoring?: boolean;
  /** Which way the dropdown opens. "down" (default) suits the top bar; "up" suits the docked
   *  command bar at the bottom of the viewport, where a downward menu would fall off-screen. */
  placement?: "down" | "up";
  /** Canvas settings, a row under the project actions. */
  onOpenSettings?: () => void;
  /** Adds a "Lotus Home" row (the canvas has no other way back to Home). */
  showHome?: boolean;
  /**
   * Receives the element where the corner's Memory and Sessions rows portal in (CanvasCornerControls);
   * it exists only while the menu is open. Those rows are React children of another component, so a
   * click on them is seen here by a native listener, not React's.
   */
  extraRowsSlot?: (el: HTMLElement | null) => void;
}

/**
 * Project switcher that replaces the static app label in the canvas top bar: the trigger shows the
 * active project's name; the dropdown lists every project in the codebase (active one checked) plus
 * actions to browse all, add a new project, or close the current one.
 */
export function CanvasProjectMenu({
  projects,
  activeProjectId,
  fallbackName,
  onSelectProject,
  onOpenCanvases,
  onNewProject,
  onCloseProject,
  restoring = false,
  placement = "down",
  onOpenSettings,
  showHome = false,
  extraRowsSlot,
}: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // The dropdown floats over the canvas, where a browser node's native child
  // WebView paints above the DOM and would clip the menu. Register it as a docked
  // occluder while open: the browser clips its native bounds around the menu and
  // stays *live* — no full-WebView park / "Paused" blackout.
  //   • edge: anchor to the menu's docking edge ("up" opens from the bottom bar →
  //     "bottom") so the clip is a clean, deterministic full-edge cut, never a
  //     corner rect whose ambiguous cut leaves the menu half-covered.
  //   • force: apply even when the cut exceeds the area-fraction cap (a menu over
  //     a large browser would otherwise be ignored and stay covered).
  useDockedOccluder(dropdownRef, open, { force: true, edge: placement === "up" ? "bottom" : "top" });

  const active = projects.find((project) => project.id === activeProjectId) ?? null;
  const triggerName = restoring
    ? "Restoring…"
    : active
      ? displayNameFor(active)
      : fallbackName
        ? basename(fallbackName)
        : "No project";
  // The chip trims from the HEAD, not the tail: a project slug's identifying part is its
  // end (e.g. "…claude-agent-teams"), so a tail-ellipsis truncation would keep the half
  // that identifies nothing. The full, untrimmed name is still reachable via `title` below.
  const triggerDisplayName = headTrimProjectName(triggerName);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Any menu row closes the menu, including rows portalled in from another component.
  useEffect(() => {
    const menu = dropdownRef.current;
    if (!open || !menu) return;
    // Deferred, never in the same click: after this native listener returns, a real click runs a
    // microtask checkpoint, React flushes the close and unmounts the menu, and the row's own React
    // onClick (dispatched later, at the root) then finds no row and never runs. That was "every
    // project row does nothing" — a synthetic test click (no checkpoint) never showed it.
    let timer: number | undefined;
    const close = (event: MouseEvent) => {
      if ((event.target as Element).closest('[role^="menuitem"]')) timer = window.setTimeout(() => setOpen(false), 0);
    };
    menu.addEventListener("click", close);
    return () => {
      menu.removeEventListener("click", close);
      window.clearTimeout(timer);
    };
  }, [open]);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="canvas-project-menu" ref={ref}>
      <button
        type="button"
        className="canvas-project-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Switch project"
        aria-busy={restoring || undefined}
        title={restoring ? "Restoring canvas" : active?.rootDir ?? fallbackName ?? triggerName}
        onClick={() => setOpen((value) => !value)}
      >
        {/* Name leads, chevron trails: a leading chevron reads as a bullet, not a disclosure
            control, and the name is the informative half of this trigger. */}
        <span className="canvas-project-trigger-name">{triggerDisplayName}</span>
        <ChevronDown size={12} strokeWidth={2.25} className="canvas-project-trigger-chev" data-open={open || undefined} aria-hidden />
      </button>

      {open && (
        <div
          ref={dropdownRef}
          className={`canvas-project-dropdown${placement === "up" ? " canvas-project-dropdown--up" : ""}`}
          role="menu"
          aria-label="Projects"
        >
          {projects.length > 0 && (
            <div className="canvas-project-group">
              {projects.map((project) => {
                const isActive = project.id === activeProjectId;
                return (
                  <button
                    key={project.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    className="canvas-project-item"
                    data-active={isActive || undefined}
                    title={project.rootDir}
                    onClick={() => run(() => onSelectProject(project.id))}
                  >
                    <span className="canvas-project-item-icon">
                      {isActive ? <Check size={14} strokeWidth={2.25} /> : <Folder size={14} strokeWidth={1.9} />}
                    </span>
                    <span className="canvas-project-item-name">{displayNameFor(project)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {projects.length > 0 ? <div className="canvas-project-sep" role="separator" /> : null}

          <button type="button" role="menuitem" className="canvas-project-action" onClick={() => run(onOpenCanvases)}>
            <LayoutGrid size={14} strokeWidth={1.9} aria-hidden />
            <span>All projects…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-project-action canvas-project-action--primary"
            onClick={() => run(onNewProject)}
          >
            <Plus size={14} strokeWidth={2.25} aria-hidden />
            <span>New project…</span>
          </button>
          {active && (
            <button type="button" role="menuitem" className="canvas-project-action" onClick={() => run(onCloseProject)}>
              <LogOut size={14} strokeWidth={1.9} aria-hidden />
              <span>Close project</span>
            </button>
          )}
          {extraRowsSlot || onOpenSettings || showHome ? <div className="canvas-project-sep" role="separator" /> : null}
          {extraRowsSlot ? <div ref={extraRowsSlot} role="none" className="canvas-project-slot" /> : null}
          {onOpenSettings ? (
            <button type="button" role="menuitem" className="canvas-project-action" onClick={() => run(onOpenSettings)}>
              <Settings size={14} strokeWidth={1.9} aria-hidden />
              <span>Canvas settings</span>
            </button>
          ) : null}
          {showHome ? (
            <Link href="/" role="menuitem" className="canvas-project-action">
              <Home size={14} strokeWidth={1.9} aria-hidden />
              <span>Lotus Home</span>
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}
