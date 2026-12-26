"use client";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  MousePointer2, Hand, Square, Diamond, Circle, ArrowUpRight, Minus, Pencil, Type, Eraser, SquareDashed,
} from "lucide-react";
import type { CanvasTool } from "../services/canvas-tool";
import {
  CANVAS_TOOL_GROUPS, DEFAULT_LAST_USED, groupOfTool, rememberTool, resolveGroupClick, type CanvasToolGroupId,
} from "../services/canvas-tool-groups";
import { useDockedOccluder } from "../hooks/useDockedOccluder";
import { useCanvasOcclusionLock } from "../hooks/useCanvasOcclusionLock";

interface ToolDef {
  label: string;
  icon: ReactNode;
  shortcut: string;
}

const TOOLS: Record<CanvasTool, ToolDef> = {
  select: { label: "Select", shortcut: "V", icon: <MousePointer2 size={16} /> },
  pan: { label: "Hand", shortcut: "H", icon: <Hand size={16} /> },
  // The Frame tool is presented as "Space" (redesign vocabulary); the tool id stays "frame".
  frame: { label: "Space", shortcut: "N", icon: <SquareDashed size={16} /> },
  rectangle: { label: "Rectangle", shortcut: "R", icon: <Square size={16} /> },
  diamond: { label: "Diamond", shortcut: "D", icon: <Diamond size={16} /> },
  ellipse: { label: "Ellipse", shortcut: "O", icon: <Circle size={16} /> },
  arrow: { label: "Arrow", shortcut: "A", icon: <ArrowUpRight size={16} /> },
  line: { label: "Line", shortcut: "L", icon: <Minus size={16} /> },
  draw: { label: "Draw", shortcut: "P", icon: <Pencil size={16} /> },
  eraser: { label: "Eraser", shortcut: "E", icon: <Eraser size={16} /> },
  text: { label: "Text", shortcut: "T", icon: <Type size={16} /> },
};

const GROUP_LABEL: Record<CanvasToolGroupId, string> = { shape: "Shape", pen: "Pen" };

/** Six slots, top to bottom. A string is a plain tool; an object is a group slot. */
const SLOTS: ReadonlyArray<CanvasTool | { group: CanvasToolGroupId }> = [
  "select", "pan", "frame", { group: "shape" }, { group: "pen" }, "text",
];

const tip = (tool: CanvasTool) => `${TOOLS[tool].label} — ${TOOLS[tool].shortcut}`;

interface CanvasToolRailProps {
  activeTool: CanvasTool;
  onSelectTool: (tool: CanvasTool) => void;
  /** Below the tools. */
  children?: ReactNode;
}

/**
 * Left-edge whiteboard tool rail: six slots. Shape and Pen are groups that show their last-used
 * tool; a first click picks that tool, a second click on the already-active group opens a flyout
 * with the whole group (see `resolveGroupClick`). Presentational: keyboard shortcuts live in the
 * page and only change `activeTool`; the rail follows that prop, so a shortcut for a grouped tool
 * also becomes that group's last-used tool.
 */
export const CanvasToolRail = memo(function CanvasToolRail({ activeTool, onSelectTool, children }: CanvasToolRailProps) {
  const railRef = useRef<HTMLElement>(null);
  // Browser nodes clip their native WebView around this rail so it never covers the tool buttons.
  useDockedOccluder(railRef);

  const [lastUsed, setLastUsed] = useState(() => rememberTool(DEFAULT_LAST_USED, activeTool));
  // Follow the active tool during render (React's "adjust state on prop change" pattern).
  const nextLastUsed = rememberTool(lastUsed, activeTool);
  if (nextLastUsed !== lastUsed) setLastUsed(nextLastUsed);

  const [openGroup, setOpenGroup] = useState<CanvasToolGroupId | null>(null);
  // The flyout floats over the canvas; park browser WebViews beneath it while it is open.
  // A shortcut that leaves the open group (e.g. V) closes its flyout.
  if (openGroup && groupOfTool(activeTool) !== openGroup) setOpenGroup(null);
  useCanvasOcclusionLock(openGroup !== null, "tool-rail-flyout");
  const groupButtonRefs = useRef<Partial<Record<CanvasToolGroupId, HTMLButtonElement | null>>>({});
  const flyoutRef = useRef<HTMLDivElement>(null);

  // Close on any pointerdown outside the open group (its button and flyout).
  useEffect(() => {
    if (!openGroup) return;
    const close = (e: PointerEvent) => {
      const target = e.target as globalThis.Node;
      if (flyoutRef.current?.contains(target) || groupButtonRefs.current[openGroup]?.contains(target)) return;
      setOpenGroup(null);
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [openGroup]);

  // Move focus into the flyout when it opens, onto the checked item.
  useEffect(() => {
    if (!openGroup) return;
    const checked = flyoutRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (checked ?? flyoutRef.current?.querySelector<HTMLElement>("[role=menuitemradio]"))?.focus();
  }, [openGroup]);

  const closeFlyout = (refocus: boolean) => {
    const group = openGroup;
    setOpenGroup(null);
    if (refocus && group) groupButtonRefs.current[group]?.focus();
  };

  const onFlyoutKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeFlyout(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  };

  const renderGroup = (group: CanvasToolGroupId) => {
    const shown = lastUsed[group];
    const pressed = groupOfTool(activeTool) === group;
    const open = openGroup === group;
    const flyoutId = `canvas-tool-rail-flyout-${group}`;
    return (
      <div key={group} className="canvas-tool-rail-slot">
        <button
          ref={(el) => { groupButtonRefs.current[group] = el; }}
          type="button"
          className="canvas-tool-rail-btn canvas-tool-rail-btn--group"
          aria-pressed={pressed}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? flyoutId : undefined}
          aria-label={`${GROUP_LABEL[group]}: ${TOOLS[shown].label}`}
          title={`${tip(shown)} · click again for more`}
          onClick={() => {
            const result = resolveGroupClick(group, activeTool, lastUsed);
            if (result.kind === "toggle-flyout") setOpenGroup(open ? null : group);
            else {
              setOpenGroup(null);
              onSelectTool(result.tool);
            }
          }}
        >
          {TOOLS[shown].icon}
          <span className="canvas-tool-rail-more" aria-hidden="true" />
        </button>
        {open ? (
          <div
            ref={flyoutRef}
            id={flyoutId}
            role="menu"
            aria-label={GROUP_LABEL[group]}
            className="canvas-tool-rail-flyout"
            onKeyDown={onFlyoutKeyDown}
          >
            {CANVAS_TOOL_GROUPS[group].map((tool) => (
              <button
                key={tool}
                type="button"
                role="menuitemradio"
                className="canvas-tool-rail-btn"
                aria-checked={activeTool === tool}
                aria-label={TOOLS[tool].label}
                title={tip(tool)}
                onClick={() => {
                  onSelectTool(tool);
                  closeFlyout(true);
                }}
              >
                {TOOLS[tool].icon}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <nav ref={railRef} className="canvas-tool-rail" aria-label="Canvas tools">
      {SLOTS.map((slot) =>
        typeof slot === "string" ? (
          <button
            key={slot}
            type="button"
            className="canvas-tool-rail-btn"
            aria-pressed={activeTool === slot}
            aria-label={TOOLS[slot].label}
            title={tip(slot)}
            onClick={() => {
              setOpenGroup(null);
              onSelectTool(slot);
            }}
          >
            {TOOLS[slot].icon}
          </button>
        ) : (
          renderGroup(slot.group)
        ),
      )}
      {children}
    </nav>
  );
});
