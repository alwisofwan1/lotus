"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { LayoutGrid, Plus } from "lucide-react";
import { frameChipTooltip, type FrameChip } from "../services/canvas-frame-switcher";
import { MAX_FRAMES } from "../services/canvas-frames";
import { useCanvasOcclusionLock } from "../hooks/useCanvasOcclusionLock";
import { useShortcutPlatform } from "@/lib/hooks/useShortcutLabel";
import { canvasSpaceFocusStore, useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { CanvasSpacePopover, type SpacePopoverSource } from "./CanvasSpacePopover";
import { useOverviewChord } from "../hooks/useCanvasSpaceFocusHotkey";
import { CanvasLevelFlash } from "./CanvasLevelFlash";

interface Props {
  chips: FrameChip[];
  overflow: FrameChip[];
  onGoToFrame: (frameId: string) => void;
  onCreateFrame: () => void;
  /** The active Space (decision 36): its pill is raised, and new nodes land in it. */
  activeFrameId?: string | null;
  /** The Overview toggle lives at the end of the same track: one control for "where am I". */
  overview?: { open: boolean; onToggle: () => void; chord?: string };
  /** In Space Focus the focused pill opens the Space popover (rename, colour, context) instead of flying. */
  space?: SpacePopoverSource;
}

/**
 * Space Switcher (ADR-0050; Frames are called Spaces in the UI): one pill per Space, with its own
 * colour dot and its name, in the centre of the Top Bar. Click opens that Space in Focus (and flies there). A Space
 * whose agent waits on the user carries a small pulsing dot, paired with "needs you" in the
 * tooltip so colour is never the only cue. Spaces past the limit (older canvases) fold into "+N".
 *
 * The focused pill is raised. The Overview button is the one switch between the two levels, Space and
 * Overview, in both directions, from a Space too (no "Back to board" step). A click on the focused pill
 * opens the Space popover (the camera is already there).
 */
export function CanvasFrameSwitcher({ chips, overflow, onGoToFrame, onCreateFrame, activeFrameId = null, overview, space }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [pop, setPop] = useState<{ frameId: string; anchor: HTMLElement } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const platform = useShortcutPlatform();
  const focusedId = useSpaceFocusFrameId();
  const chord = useOverviewChord() ?? overview?.chord;
  const tooltip = (chip: FrameChip) => frameChipTooltip(chip, platform);
  const names = useMemo(() => new Map([...chips, ...overflow].map((c) => [c.frameId, c.name])), [chips, overflow]);
  // The overflow menu floats over the canvas; park browser WebViews beneath it while it is open.
  useCanvasOcclusionLock(menuOpen, "frame-overflow-menu");
  // The popover belongs to the focused Space: leaving Focus or following another Space hides it.
  // Dropped (not just hidden) so re-entering Focus later does not reopen it by itself.
  if (pop && pop.frameId !== focusedId) setPop(null);
  const openPop = pop && space && pop.frameId === focusedId ? pop : null;

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as globalThis.Node)) setMenuOpen(false);
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [menuOpen]);

  // Arrow keys walk the pills (Tab reaches the group once); Enter/click activates natively.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && menuOpen) {
      setMenuOpen(false);
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-frame-chip]"));
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    items[(at + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  // Decision 33: no "+" once the canvas holds the maximum.
  const atLimit = chips.length + overflow.length >= MAX_FRAMES;
  const overflowNeedsYou = overflow.some((c) => c.needsYou);
  const label = (chip: FrameChip) => (chip.frameId === activeFrameId ? `${tooltip(chip)} · active` : tooltip(chip));

  return (
    <div ref={rootRef} className="canvas-frame-switcher" role="group" aria-label="Spaces" data-testid="frame-switcher" onKeyDown={onKeyDown}>
      {chips.map((chip) => (
        <button
          key={chip.frameId}
          type="button"
          className="canvas-frame-chip"
          data-frame-chip
          data-frame-id={chip.frameId}
          data-needs-you={chip.needsYou ? "true" : undefined}
          data-tone={chip.tone}
          aria-current={chip.frameId === activeFrameId ? "true" : undefined}
          data-space-focus={chip.frameId === focusedId ? "true" : undefined}
          title={label(chip)}
          aria-label={label(chip)}
          style={{ "--space-color": chip.color } as React.CSSProperties}
          aria-haspopup={space && chip.frameId === focusedId ? "dialog" : undefined}
          aria-expanded={space && chip.frameId === focusedId ? openPop?.frameId === chip.frameId : undefined}
          onClick={(e) => {
            if (space && chip.frameId === focusedId) {
              const pill = e.currentTarget;
              setPop(openPop ? null : { frameId: chip.frameId, anchor: pill });
              return;
            }
            // A pill opens its Space in Focus, so its split controls (minimize, maximize) are there at once.
            // Without a canvas to answer (tests, a host without Focus) it only flies.
            if (!canvasSpaceFocusStore.request(chip.frameId)) onGoToFrame(chip.frameId);
          }}
        >
          <i className="canvas-frame-chip-dot" aria-hidden="true" />
          <span className="canvas-frame-chip-name">{chip.name}</span>
          {chip.needsYou ? <i className="canvas-frame-chip-ping" aria-hidden="true" /> : null}
        </button>
      ))}
      {overflow.length > 0 ? (
        <span className="canvas-frame-overflow">
          <button
            type="button"
            className="canvas-frame-chip"
            data-frame-chip
            data-needs-you={overflowNeedsYou ? "true" : undefined}
            aria-current={overflow.some((c) => c.frameId === activeFrameId) ? "true" : undefined}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={`${overflow.length} more Spaces${overflowNeedsYou ? " · needs you" : ""}`}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {`+${overflow.length}`}
            {overflowNeedsYou ? <i className="canvas-frame-chip-ping" aria-hidden="true" /> : null}
          </button>
          {menuOpen ? (
            <div className="canvas-frame-menu" role="menu" data-testid="frame-overflow-menu">
              {overflow.map((chip) => (
                <button
                  key={chip.frameId}
                  type="button"
                  role="menuitem"
                  className="canvas-frame-menu-item"
                  aria-current={chip.frameId === activeFrameId ? "true" : undefined}
                  style={{ "--space-color": chip.color } as React.CSSProperties}
                  onClick={() => {
                    setMenuOpen(false);
                    onGoToFrame(chip.frameId);
                  }}
                >
                  <i className="canvas-frame-chip-dot" aria-hidden="true" />
                  <span className="canvas-frame-menu-name">{chip.name}</span>
                  {chip.needsYou ? <span className="canvas-frame-menu-need">needs you</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </span>
      ) : null}
      {atLimit ? null : (
        <button type="button" className="canvas-frame-chip canvas-frame-chip--icon" data-frame-chip aria-label="New Space" title="New Space" onClick={onCreateFrame}>
          <Plus size={14} aria-hidden="true" />
        </button>
      )}
      {overview ? (
        <>
          <span className="canvas-frame-switcher-sep" aria-hidden="true" />
          {/* One button, two levels: from a Space (or the board) it opens the Overview; in the Overview
              it goes back into the Space you came from. ⌃0 does the same; Esc too, but only from a
              focused Space or the Overview, so the tooltip names Esc only there. */}
          <button
            type="button"
            className="canvas-frame-chip canvas-frame-chip--icon"
            data-frame-chip
            aria-pressed={overview.open}
            aria-label={overview.open ? "Leave overview" : "Overview of all Spaces"}
            title={[overview.open ? "Leave overview" : "Overview", [chord, overview.open || focusedId ? "Esc" : null].filter(Boolean).join(" or ")].filter(Boolean).join(" · ")}
            onClick={overview.onToggle}
          >
            <LayoutGrid size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </>
      ) : null}
      {overview ? <CanvasLevelFlash names={names} chord={chord} /> : null}
      {openPop && space ? (
        <CanvasSpacePopover key={openPop.frameId} frameId={openPop.frameId} anchor={openPop.anchor} {...space} onClose={() => setPop(null)} />
      ) : null}
    </div>
  );
}
