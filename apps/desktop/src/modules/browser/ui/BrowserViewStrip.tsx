"use client";

import { ArrowUpRight, Code, Columns2, LogOut, Maximize2, Minus, Monitor, MonitorSmartphone, Pin, Plus, RotateCw, Smartphone, Tablet, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import type { BrowserView } from "../domain/view";
import type { MoveOffer } from "../store/move-hosts";
import { VIEWPORT_MODES, VIEWPORT_PRESETS, ZOOM_STEPS, stepZoom, zoomLabel, type ViewportMode } from "@/lib/browser-viewport";

// What ⋯ opens (mockups/lotus-browser-chrome.html, Lotus Task #373): the bar itself turns into
// these controls, or a row right under it when the bar is narrow. Never a popup: the page is a
// native view drawn above the DOM, so a popup over it shows a still photo of the page, and a
// change made from the popup would stay unseen until it closed.

export const MODE_ICON: Record<ViewportMode, LucideIcon> = { auto: Maximize2, desktop: Monitor, tablet: Tablet, mobile: Smartphone };

const MODE_NAME: Record<ViewportMode, string> = { auto: "Auto", desktop: "Desktop", tablet: "Tablet", mobile: "Mobile" };

/** Below this bar width the strip takes its own row under the bar. */
export const STRIP_INLINE_MIN_WIDTH = 580;

function modeTitle(mode: ViewportMode): string {
  if (mode === "auto") return "Auto · fills the panel";
  const { label, width, height } = VIEWPORT_PRESETS[mode];
  return `${label} · ${width} × ${height}`;
}

interface BrowserViewStripProps {
  view: BrowserView;
  onView: (next: BrowserView) => void;
  /** Desktop, tablet and mobile together. Absent: no page to show. */
  onAllSizes?: () => void;
  /** Absent: this page is home already, or there is no page. */
  onMakeHome?: () => void;
  /** Absent: the page cannot open outside (no page, or an address the system browser cannot take). */
  onOpenOutside?: () => void;
  /** Absent: no page to inspect. */
  onInspect?: () => void;
  /** How the inspect keys read on this platform. */
  inspectKeys?: string;
  /** Code panes only: undefined hides the button, null shows it off (no page yet). */
  onOpenBeside?: (() => void) | null;
  /** To Code, or to Chat, without loading the page again. Absent: this page stays here. */
  move?: MoveOffer | null;
  /** Done, or Escape: the bar comes back. */
  onDone: () => void;
}

export function BrowserViewStrip({ view, onView, onAllSizes, onMakeHome, onOpenOutside, onInspect, inspectKeys = "⌥⌘I", onOpenBeside, move, onDone }: BrowserViewStripProps) {
  const strip = useRef<HTMLDivElement>(null);
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });

  // Keyboard users land on the picked viewport.
  useEffect(() => {
    strip.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      doneRef.current();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);

  const device = view.mode !== "auto";
  const minZoom = ZOOM_STEPS[0];
  const maxZoom = ZOOM_STEPS[ZOOM_STEPS.length - 1];

  return (
    <div ref={strip} className="chat-stage-strip" role="toolbar" aria-label="View">
      <div className="chat-stage-strip-seg" role="radiogroup" aria-label="Viewport">
        {VIEWPORT_MODES.map((mode) => {
          const Icon = MODE_ICON[mode];
          const on = view.mode === mode;
          return (
            <button key={mode} type="button" role="radio" aria-checked={on} aria-label={modeTitle(mode)} title={modeTitle(mode)} onClick={() => onView({ ...view, mode, rotated: false })}>
              <Icon size={14} aria-hidden />
              {on && <span>{MODE_NAME[mode]}</span>}
            </button>
          );
        })}
        <button type="button" aria-label="All sizes" title="All sizes · desktop, tablet and mobile together" disabled={!onAllSizes} onClick={onAllSizes}>
          <MonitorSmartphone size={14} aria-hidden />
        </button>
      </div>
      <button type="button" className="chat-stage-nav" aria-label="Rotate" title={device ? "Rotate" : "Rotate · Tablet or Mobile"} disabled={!device} onClick={() => onView({ ...view, rotated: !view.rotated })}>
        <RotateCw size={14} aria-hidden />
      </button>
      <span className="chat-stage-strip-hair" aria-hidden />
      <div className="chat-stage-strip-zoom" role="group" aria-label="Zoom" title={device ? "A device frame fits itself" : undefined}>
        <button type="button" className="chat-stage-nav" aria-label="Zoom out" disabled={device || view.zoom <= minZoom} onClick={() => onView({ ...view, zoom: stepZoom(view.zoom, "out") })}>
          <Minus size={13} aria-hidden />
        </button>
        <button type="button" className="chat-stage-strip-zoomval" aria-label="Actual size" title={device ? undefined : "Actual size"} disabled={device} onClick={() => onView({ ...view, zoom: 1 })}>
          {device ? "Fit" : zoomLabel(view.zoom)}
        </button>
        <button type="button" className="chat-stage-nav" aria-label="Zoom in" disabled={device || view.zoom >= maxZoom} onClick={() => onView({ ...view, zoom: stepZoom(view.zoom, "in") })}>
          <Plus size={13} aria-hidden />
        </button>
      </div>
      <span className="chat-stage-strip-hair" aria-hidden />
      <button type="button" className="chat-stage-nav" aria-label="Make this home" title="Make this home" disabled={!onMakeHome} onClick={onMakeHome}>
        <Pin size={14} aria-hidden />
      </button>
      <button type="button" className="chat-stage-nav" aria-label="Inspect element" title={`Inspect element · ${inspectKeys}`} disabled={!onInspect} onClick={onInspect}>
        <Code size={14} aria-hidden />
      </button>
      {onOpenBeside !== undefined && (
        <button type="button" className="chat-stage-nav" aria-label="Open beside" title="Open beside · this page in a second browser pane" disabled={!onOpenBeside} onClick={onOpenBeside ?? undefined}>
          <Columns2 size={14} aria-hidden />
        </button>
      )}
      <button type="button" className="chat-stage-nav" aria-label="Open in default browser" title="Open in default browser" disabled={!onOpenOutside} onClick={onOpenOutside}>
        <ArrowUpRight size={14} aria-hidden />
      </button>
      <span className="chat-stage-strip-grow" />
      {move && (
        <button type="button" className="chat-stage-strip-move" aria-label={move.label} title={move.hint} disabled={!move.go} onClick={move.go ?? undefined}>
          <LogOut size={14} aria-hidden />
          <span>{move.label}</span>
        </button>
      )}
      <button type="button" className="chat-stage-strip-done" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
