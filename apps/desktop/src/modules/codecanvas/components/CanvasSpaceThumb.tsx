"use client";
import { useLayoutEffect, useRef } from "react";
import type { Node } from "@xyflow/react";
import { paneLabel } from "../services/canvas-space-minimize";
import { drawPaneThumb } from "../services/motion/pane-bitmap";
import { springEasing } from "../services/motion/canvas-spring";
import { canvasMotionEnabled } from "../services/canvas-motion";
import type { GenieRect } from "../services/canvas-genie";

/** Thumbnail size in CSS px: fits the Top Bar control height with a 2 px inset (mockups/space-flip-stage.html). */
const THUMB_W = 34;
const THUMB_H = 22;

export interface SpaceThumbProps {
  node: Node;
  /** The Genie is flying into it, or out of it: the chip's opacity follows `--genie-chip`. */
  pending: boolean;
  /** A picture of a pane (cached at minimize, or drawn once on demand for a pane that was minimized on load). */
  pictureOf: (id: string) => HTMLCanvasElement | null;
  /** Its settled rect, read before it starts growing open: where the Genie must land. */
  onSettled: (id: string, rect: GenieRect) => void;
  onRestore: (id: string, el: HTMLElement | null) => void;
}

/**
 * A minimized pane in the Top Bar: a small picture of the pane plus its name (the name hides in a narrow window,
 * then it lives in the tooltip). A new chip grows open on a spring while its pane is drawn in, so the bar makes
 * room as the pane arrives instead of jumping.
 */
export function CanvasSpaceThumb({ node, pending, pictureOf, onSettled, onRestore }: SpaceThumbProps) {
  const label = paneLabel(node);
  const ref = useRef<HTMLButtonElement>(null);
  const thumb = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = thumb.current;
    const source = pictureOf(node.id);
    if (!canvas || !source) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(THUMB_W * dpr);
    canvas.height = Math.round(THUMB_H * dpr);
    drawPaneThumb(canvas, source);
  }, [pictureOf, node.id]);

  // Mount: report where the chip will sit, then grow it open from nothing (before the first paint).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    onSettled(node.id, { left: r.left, top: r.top, width: r.width, height: r.height });
    if (!pending || !canvasMotionEnabled() || typeof el.animate !== "function") return;
    const { easing, ms } = springEasing();
    el.animate([{ width: "0px", paddingRight: "0px" }, { width: `${r.width}px` }], { duration: ms * 0.6, easing });
    // Only on mount: a chip that is already in the bar never re-grows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <button
      ref={ref}
      type="button"
      className="canvas-space-thumb"
      data-space-thumb={node.id}
      data-kind={node.type}
      data-pending={pending ? "true" : undefined}
      aria-label={`Restore ${label}`}
      title={label}
      onClick={(e) => onRestore(node.id, e.currentTarget)}
    >
      <canvas ref={thumb} className="canvas-space-thumb-picture" aria-hidden="true" />
      <span className="canvas-space-thumb-name">{label}</span>
    </button>
  );
}
