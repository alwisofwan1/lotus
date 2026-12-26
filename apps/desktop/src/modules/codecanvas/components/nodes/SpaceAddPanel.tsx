"use client";
import { useRef, useState, type KeyboardEvent } from "react";
import { Globe } from "lucide-react";
import { looksLikeBrowserUrl, normalizeBrowserUrl } from "../../services/browser-url";
import { useFrameActions, type SpaceSpawnKind } from "./frame-actions-context";
import { SPACE_ADD_ART } from "./space-add-art";

interface Tile {
  kind: SpaceSpawnKind;
  label: string;
  /** Extra words the search matches, besides the label. */
  words: string;
}

const TILES: readonly Tile[] = [
  { kind: "terminal", label: "Terminal", words: "shell zsh bash cli command" },
  { kind: "agent", label: "Agent", words: "claude codex ai assistant" },
  { kind: "note", label: "Note", words: "write text markdown" },
  { kind: "browser", label: "Browser", words: "web page url site" },
  { kind: "context", label: "Context", words: "files docs knowledge" },
  { kind: "board", label: "Board", words: "draw sketch whiteboard canvas diagram" },
];
const COLUMNS = 4;

/** The tiles a query keeps: all when empty, the browser alone for an address, else a label or word match. */
export function filterSpaceAddTiles(query: string): readonly Tile[] {
  const q = query.trim().toLowerCase();
  if (!q) return TILES;
  if (looksLikeBrowserUrl(q)) return TILES.filter((t) => t.kind === "browser");
  return TILES.filter((t) => t.label.toLowerCase().includes(q) || t.words.includes(q));
}

/**
 * The Space "Add" panel body: a search field over a grid of drawn tiles. Typing filters the tiles; ↵ adds
 * the first one, or opens a browser on an address. Arrows move between the field and the tiles.
 * Rendered by FrameTabMenu (kind "add"), which owns placement, the portal and closing.
 */
export function SpaceAddPanel({ frameId, onDone }: { frameId: string; onDone: () => void }) {
  const actions = useFrameActions();
  const [query, setQuery] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);
  const q = query.trim();
  const isUrl = looksLikeBrowserUrl(q);
  const tiles = filterSpaceAddTiles(q);
  const boardBlock = actions.boardBlock?.(frameId) ?? null;
  // On a Board: the other tiles open in another Space, and the panel says which.
  const rule = actions.addRule?.(frameId) ?? null;
  const blocked = (t: Tile) => (t.kind === "board" ? boardBlock !== null : Boolean(rule?.blocked));
  const why = [rule?.text, tiles.some((t) => t.kind === "board") ? boardBlock : null].filter(Boolean).join(" ");
  const first = q && !isUrl ? tiles.find((t) => !blocked(t)) : undefined;

  const add = (kind: SpaceSpawnKind, options?: { url?: string }) => {
    onDone();
    if (options) actions.spawn(frameId, kind, options);
    else actions.spawn(frameId, kind);
  };
  const openUrl = () => !rule?.blocked && add("browser", { url: normalizeBrowserUrl(q) });
  const tileButtons = () => Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);

  const onFieldKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (isUrl) openUrl();
      else if (first) add(first.kind);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      tileButtons()[0]?.focus();
    }
  };
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!step) return;
    const buttons = tileButtons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next = at + step;
    if (next < 0) (e.currentTarget.closest("[data-space-add]")?.querySelector("input") as HTMLInputElement | null)?.focus();
    else buttons[Math.min(next, buttons.length - 1)]?.focus();
  };

  return (
    <>
      <div className="canvas-space-add-top">
        <input
          className="canvas-space-add-field"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onFieldKey}
          placeholder="What do you want to add? Or type a URL"
          aria-label="Search, or type a URL"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {tiles.length > 0 ? (
        <div ref={gridRef} className="canvas-space-add-grid" onKeyDown={onGridKey}>
          {tiles.map((t) => {
            const Art = SPACE_ADD_ART[t.kind];
            return (
              <button
                key={t.kind}
                type="button"
                className="canvas-space-add-tile"
                data-hit={first === t ? "true" : undefined}
                aria-label={`New ${t.label.toLowerCase()}`}
                disabled={blocked(t)}
                aria-describedby={blocked(t) ? "canvas-space-add-why" : undefined}
                onClick={() => add(t.kind)}
              >
                <span className="canvas-space-add-art">
                  <Art />
                </span>
                {t.label}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="canvas-space-add-empty">Nothing to add by that name.</p>
      )}
      {why && tiles.length > 0 ? (
        <p id="canvas-space-add-why" className="canvas-space-add-why">
          {why}
        </p>
      ) : null}
      {isUrl ? (
        <div className="canvas-space-add-foot">
          <button type="button" className="canvas-space-add-row" data-hit="true" onClick={openUrl}>
            <Globe size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>
              Open <em>{q}</em>
            </span>
            <kbd>↵</kbd>
          </button>
        </div>
      ) : null}
    </>
  );
}
