"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useProjectActivities } from "../hooks/useProjectActivities";
import { headTrimProjectName } from "../services/project-label";
import { projectDisplayName } from "../services/recent-projects";
import { CanvasProjectPanel, type CanvasProjectPanelProps } from "./CanvasProjectPanel";

interface Props extends Omit<CanvasProjectPanelProps, "activities" | "placement" | "onDismiss"> {
  /** Fallback label (the resolved project path) used when no project matches activeProjectId. */
  fallbackName?: string | null;
  /** Shows a neutral boot/open label while project metadata is still being restored. */
  restoring?: boolean;
  /** Which way the panel opens. "down" (default) suits the top bar; "up" a bar at the bottom. */
  placement?: "down" | "up";
}

/**
 * Project switcher in the canvas top bar: the trigger shows the active project's name and opens
 * {@link CanvasProjectPanel}.
 */
export function CanvasProjectMenu({ fallbackName, restoring = false, placement = "down", ...panel }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activities = useProjectActivities();
  const waiting = panel.projects.filter((project) => project.id !== panel.activeProjectId && activities.get(project.id)?.needsYou.length);
  const waitingWords = waiting.length ? `An agent needs you in ${waiting.map(projectDisplayName).join(", ")}` : undefined;

  const active = panel.projects.find((project) => project.id === panel.activeProjectId) ?? null;
  const triggerName = restoring
    ? "Restoring…"
    : active
      ? projectDisplayName(active)
      : fallbackName
        ? fallbackName.split("/").filter(Boolean).pop() ?? fallbackName
        : "No project";

  const dismiss = useCallback((refocus?: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) dismiss();
    };
    // Escape inside the panel is the panel's own; this one covers focus that left it.
    const onKeyDown = (event: KeyboardEvent) => {
      // By path, not `contains`: the panel may already have removed the element the key was pressed on.
      const inPanel = event.composedPath().some((el) => el instanceof Element && el.classList.contains("canvas-project-panel"));
      if (event.key === "Escape" && !inPanel) dismiss();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, dismiss]);

  return (
    <div className="canvas-project-menu" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className="canvas-project-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Switch project"
        aria-busy={restoring || undefined}
        title={restoring ? "Restoring canvas" : waitingWords ?? active?.rootDir ?? fallbackName ?? triggerName}
        onClick={() => setOpen((value) => !value)}
      >
        {/* Name leads, chevron trails: a leading chevron reads as a bullet, not a disclosure control.
            The name is trimmed from the HEAD: a slug's identifying part is its end. */}
        <span className="canvas-project-trigger-name">{headTrimProjectName(triggerName)}</span>
        {waitingWords ? <i className="canvas-project-dot" data-tone="needs-you" aria-hidden /> : null}
        <ChevronDown size={12} strokeWidth={2.25} className="canvas-project-trigger-chev" data-open={open || undefined} aria-hidden />
      </button>
      {open ? <CanvasProjectPanel {...panel} activities={activities} placement={placement} onDismiss={dismiss} /> : null}
    </div>
  );
}
