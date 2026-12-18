"use client";
import { useLayoutEffect, useRef } from "react";
import type { Node } from "@xyflow/react";
import { AlignLeft, Globe, SquareTerminal } from "lucide-react";
import { paneLabel } from "../services/canvas-space-minimize";
import { chipKind, drawChipPicture } from "../services/motion/chip-picture";
import type { ChipFace } from "../services/canvas-space-minimize-store";
import { canvasMotionEnabled } from "../services/canvas-motion";
import type { GenieRect } from "../services/canvas-genie";

/** Chip size in CSS px (mockups/canvas-minimize-chips.html). The CSS sets the same size. */
export const THUMB_W = 62;
export const THUMB_H = 34;
/** The chip slot opens on the same curve the panes close the gap on. */
const OPEN_EASE = "cubic-bezier(.16,1,.3,1)";
export const CHIP_OPEN_MS = 216;

export interface SpaceThumbProps {
  node: Node;
  /** The pane is flying into it, or out of it: the chip's opacity follows `--genie-chip`. */
  pending: boolean;
  /** Grow open on mount (false: it was dropped into a seat that is open already). */
  grow?: boolean;
  /** Its face: kept at minimize, or read once on demand for a pane that was minimized on load. */
  faceOf: (id: string) => ChipFace | null;
  /** Its settled rect, read before it starts growing open: where the flight must land. */
  onSettled: (id: string, rect: GenieRect) => void;
  onRestore: (id: string, el: HTMLElement | null) => void;
}

/** Draw a chip face into `canvas` at `w`×`h` CSS px. */
export function paintChipFace(canvas: HTMLCanvasElement | null, face: ChipFace | null, w: number, h: number): void {
  if (!canvas || !face) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  if (face.image) drawCover(canvas, face.image, face.headerFrac ?? 0);
  else drawChipPicture(canvas, face.content, face.colors, dpr);
}

/** The pane picture below its header, scaled to cover the chip from its top-left corner (Dia style). */
function drawCover(canvas: HTMLCanvasElement, image: ImageBitmap, headerFrac: number): void {
  const g = canvas.getContext("2d");
  if (!g) return;
  const sy = Math.round(image.height * headerFrac);
  const sh = image.height - sy;
  const scale = Math.max(canvas.width / image.width, canvas.height / sh);
  g.imageSmoothingQuality = "high";
  g.drawImage(image, 0, sy, canvas.width / scale, canvas.height / scale, 0, 0, canvas.width, canvas.height);
}

/** The app icon in a chip's corner: which kind of pane this is. */
export function ChipBadge({ node }: { node: Pick<Node, "type"> }) {
  const kind = chipKind(node);
  const Icon = kind === "web" ? Globe : kind === "note" ? AlignLeft : SquareTerminal;
  return (
    <span className="canvas-space-thumb-badge" data-kind={kind} aria-hidden="true">
      <Icon size={10} strokeWidth={2.2} />
    </span>
  );
}

/**
 * A minimized pane in the Top Bar, Dia style: a miniature of the pane body with an app-icon badge on its
 * corner, the name in the tooltip only. A new chip grows open while its pane flies in, so the bar makes room as
 * the pane arrives instead of jumping, and gives a small pop when the pane lands.
 */
export function CanvasSpaceThumb({ node, pending, grow = true, faceOf, onSettled, onRestore }: SpaceThumbProps) {
  const label = paneLabel(node);
  const ref = useRef<HTMLButtonElement>(null);
  const thumb = useRef<HTMLCanvasElement>(null);
  const wasPending = useRef(pending);
  const opened = useRef(false);

  useLayoutEffect(() => paintChipFace(thumb.current, faceOf(node.id), THUMB_W, THUMB_H), [faceOf, node.id]);

  // Mount: report where the chip will sit, then grow it open from nothing (before the first paint).
  // Once per element: React's dev StrictMode runs a mount effect twice, and the second run read the chip mid-grow
  // (0 px wide), so the flight aimed at a 0-wide chip and a 0 → 0 grow held the slot shut, then snapped open.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || opened.current) return;
    opened.current = true;
    const r = el.getBoundingClientRect();
    onSettled(node.id, { left: r.left, top: r.top, width: r.width, height: r.height });
    if (!pending || !grow || !canvasMotionEnabled() || typeof el.animate !== "function") return;
    el.animate([{ width: "0px", marginRight: "-0.75rem" }, { width: `${r.width}px`, marginRight: "0px" }], { duration: CHIP_OPEN_MS, easing: OPEN_EASE });
    // Only on mount: a chip that is already in the bar never re-grows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The pane has landed: a small pop, the chip "catches" it.
  useLayoutEffect(() => {
    const el = ref.current;
    const landed = wasPending.current && !pending;
    wasPending.current = pending;
    if (!landed || !el || !canvasMotionEnabled() || typeof el.animate !== "function") return;
    el.animate([{ transform: "scale(1.08)" }, { transform: "scale(1)" }], { duration: 180, easing: "ease-out" });
  }, [pending]);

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
      <span className="canvas-space-thumb-mini">
        <canvas ref={thumb} className="canvas-space-thumb-picture" aria-hidden="true" />
      </span>
      <ChipBadge node={node} />
    </button>
  );
}
