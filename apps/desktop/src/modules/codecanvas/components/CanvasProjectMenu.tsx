"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { headTrimProjectName } from "../services/project-label";
import { projectDisplayName } from "../services/recent-projects";
import { CanvasProjectPanel, type CanvasProjectPanelProps } from "./CanvasProjectPanel";

interface Props extends Omit<CanvasProjectPanelProps, "placement" | "onDismiss"> {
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
      if (event.key === "Escape") dismiss();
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
        title={restoring ? "Restoring canvas" : active?.rootDir ?? fallbackName ?? triggerName}
        onClick={() => setOpen((value) => !value)}
      >
        {/* Name leads, chevron trails: a leading chevron reads as a bullet, not a disclosure control.
            The name is trimmed from the HEAD: a slug's identifying part is its end. */}
        <span className="canvas-project-trigger-name">{headTrimProjectName(triggerName)}</span>
        <ChevronDown size={12} strokeWidth={2.25} className="canvas-project-trigger-chev" data-open={open || undefined} aria-hidden />
      </button>
      {open ? <CanvasProjectPanel {...panel} placement={placement} onDismiss={dismiss} /> : null}
    </div>
  );
}
