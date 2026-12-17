"use client";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@xyflow/react";
import { Check, ChevronDown, Maximize2, MoreHorizontal, Plus } from "lucide-react";
import { FRAME_COLORS, frameColorCss, frameColorOf } from "../../services/canvas-frame-palette";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { useSpaceFocusButtonTitle } from "../../hooks/useCanvasSpaceFocusHotkey";
import { useFrameActions } from "./frame-actions-context";
import type { FrameMenuKind } from "./FrameTabMenu";

interface Props {
  frameId: string;
  title: string;
  colorId: string | undefined;
  /** The Space's own box; the pill floats above its screen rect. */
  targetRef: RefObject<HTMLElement | null>;
  /** Changes whenever the box moves or resizes in flow space, so the pill re-measures. */
  layoutKey: string;
  openMenu: FrameMenuKind | null;
  onOpenMenu: (kind: FrameMenuKind, anchor: DOMRect) => void;
}

/** Screen px between the pill and the top edge of the Space. */
const GAP = 10;
/** Never closer than this to the window's top edge. */
const MIN_TOP = 8;

/**
 * The selected Space's one floating pill: "Add ▾", the six colours inline (current one ringed), "Fit", "Focus" and "⋯"
 * (rename / delete). A portal to document.body positioned from the Space's screen rect, so it keeps a readable
 * size at any canvas zoom, like the menus it opens. It follows pan and zoom through the transform it reads.
 *
 * occlusion-exempt: a small toolbar anchored to the selected Space, not a modal or a layer over the canvas;
 * the menus it opens (FrameTabMenu) take the occlusion lock themselves.
 */
export function FrameSelectionPill({ frameId, title, colorId, targetRef, layoutKey, openMenu, onOpenMenu }: Props) {
  const actions = useFrameActions();
  const focusTitle = useSpaceFocusButtonTitle();
  const transform = useStore((s) => s.transform);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    const r = target.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 36;
    const next = { left: Math.round(r.left), top: Math.round(Math.max(MIN_TOP, r.top - h - GAP)) };
    setPos((p) => (p && p.left === next.left && p.top === next.top ? p : next));
  }, [targetRef, transform, layoutKey]);

  const current = frameColorOf(colorId);
  const name = title || "Space";
  const open = (kind: FrameMenuKind) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onOpenMenu(kind, e.currentTarget.getBoundingClientRect());
  };

  return createPortal(
    <div
      ref={ref}
      className="canvas-frame-pill nodrag nopan"
      role="toolbar"
      aria-label={`${name} Space`}
      data-testid="frame-selection-pill"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      // Portal events still bubble through the React tree to the node; the pill's clicks are its own.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="canvas-frame-pill-btn"
        aria-haspopup="menu"
        aria-expanded={openMenu === "add"}
        title="Add a terminal or agent here"
        onClick={open("add")}
      >
        <Plus size={13} aria-hidden="true" />
        Add
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      <span className="canvas-frame-pill-sep" aria-hidden="true" />
      <span className="canvas-frame-pill-swatches" role="radiogroup" aria-label="Colour">
        {FRAME_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={c.id === current.id}
            aria-label={c.name}
            title={c.name}
            className="canvas-frame-pill-swatch"
            style={{ background: frameColorCss(c.id) }}
            onClick={() => {
              if (c.id !== current.id) actions.recolor(frameId, c.id);
            }}
          >
            {c.id === current.id ? <Check size={11} aria-hidden="true" /> : null}
          </button>
        ))}
      </span>
      <span className="canvas-frame-pill-sep" aria-hidden="true" />
      <button type="button" className="canvas-frame-pill-btn" title="Fit the Space to its content" onClick={() => actions.fit(frameId)}>
        Fit
      </button>
      <button
        type="button"
        className="canvas-frame-pill-btn"
        title={focusTitle}
        onClick={() => canvasSpaceFocusStore.request(frameId)}
      >
        <Maximize2 size={12} aria-hidden="true" />
        Focus
      </button>
      <button
        type="button"
        className="canvas-frame-pill-btn canvas-frame-pill-btn--icon"
        aria-label={`${name} menu`}
        aria-haspopup="menu"
        aria-expanded={openMenu === "more"}
        title="Rename or delete"
        onClick={open("more")}
      >
        <MoreHorizontal size={15} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  );
}
