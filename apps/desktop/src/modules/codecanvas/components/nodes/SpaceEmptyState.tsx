"use client";
import { useEffect, useRef } from "react";
import { useStore } from "@xyflow/react";
import { Search } from "lucide-react";
import { isMacPlatform } from "@/lib/platform";
import { canvasOverlayOpen } from "../../services/canvas-open-overlay";
import { useOverviewChord } from "../../hooks/useCanvasSpaceFocusHotkey";
import { useFrameActions, type SpaceSpawnKind } from "./frame-actions-context";
import { SPACE_ADD_ART } from "./space-add-art";

/** The same tiles as the Add panel, in the same order: keys 1–6 pick them. */
export const SPACE_EMPTY_TILES: readonly { kind: SpaceSpawnKind; label: string }[] = [
  { kind: "terminal", label: "Terminal" },
  { kind: "agent", label: "Agent" },
  { kind: "note", label: "Note" },
  { kind: "browser", label: "Browser" },
  { kind: "context", label: "Context" },
  { kind: "board", label: "Board" },
];

/** A typed key belongs to whatever has focus: a field, a terminal, an editor, or an open menu. */
function keyBelongsElsewhere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return true;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return true;
  if (target?.closest(".xterm, .monaco-editor")) return true;
  return canvasOverlayOpen();
}

/**
 * The empty Space in Focus (mockups/canvas-space-empty.html): it says so in the middle of the Space and offers
 * the Add panel's tiles. A click, or 1–6 while nothing else takes keys, adds that item, which then fills
 * the Space. "Search…" (or /) opens the full Add panel. Counter-scaled so it reads at any Focus zoom.
 */
export function SpaceEmptyState({ frameId, name, onSearch }: { frameId: string; name: string; onSearch: (anchor: DOMRect) => void }) {
  const actions = useFrameActions();
  const zoom = useStore((s) => s.transform[2]);
  const overviewChord = useOverviewChord();
  const searchRef = useRef<HTMLButtonElement>(null);
  const live = useRef({ actions, onSearch, frameId });
  live.current = { actions, onSearch, frameId };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (keyBelongsElsewhere(event)) return;
      const tile = SPACE_EMPTY_TILES[Number(event.key) - 1];
      if (tile) {
        event.preventDefault();
        live.current.actions.spawn(live.current.frameId, tile.kind);
      } else if (event.key === "/" && searchRef.current) {
        event.preventDefault();
        live.current.onSearch(searchRef.current.getBoundingClientRect());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="canvas-space-empty nodrag nopan"
      data-testid="space-empty-state"
      style={{ transform: `translate(-50%, -50%) scale(${1 / Math.max(zoom, 0.01)})` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="canvas-space-empty-head">
        <span className="canvas-space-empty-title">{`${name} is empty`}</span>
        <span className="canvas-space-empty-lede">Choose what goes here</span>
      </div>
      <div className="canvas-space-empty-tiles" role="group" aria-label={`Add to ${name}`}>
        {SPACE_EMPTY_TILES.map((t, i) => {
          const Art = SPACE_ADD_ART[t.kind];
          return (
            <button
              key={t.kind}
              type="button"
              className="canvas-space-empty-tile"
              aria-label={`New ${t.label.toLowerCase()}`}
              aria-keyshortcuts={String(i + 1)}
              title={`${t.label} (${i + 1})`}
              onClick={() => actions.spawn(frameId, t.kind)}
            >
              <span className="canvas-space-empty-key" aria-hidden="true">
                {i + 1}
              </span>
              <span className="canvas-space-add-art">
                <Art />
              </span>
              <span className="canvas-space-empty-label">{t.label}</span>
            </button>
          );
        })}
      </div>
      <div className="canvas-space-empty-foot">
        <button
          ref={searchRef}
          type="button"
          className="canvas-space-empty-search"
          aria-keyshortcuts="/"
          onClick={(e) => onSearch(e.currentTarget.getBoundingClientRect())}
        >
          <Search size={13} strokeWidth={2} aria-hidden="true" />
          Search or paste a URL
          <kbd>/</kbd>
        </button>
        <span className="canvas-space-empty-hint">
          {overviewChord ? (
            <>
              <kbd>{overviewChord}</kbd> Overview
            </>
          ) : null}
          <kbd>{isMacPlatform() ? "⌃1–9" : "Alt+1–9"}</kbd> Spaces
        </span>
      </div>
    </div>
  );
}
