import type { Node, NodeChange } from "@xyflow/react";
import type { CanvasShapeNodeData, CanvasShapeStyle } from "../types/canvas";
import { nodeRect, type Rect } from "./board-agent/board-shapes";

/** Resizing a whole group of shapes from one corner. Always in proportion, so words and boxes keep fitting. */
export type Corner = "nw" | "ne" | "sw" | "se";
interface Point { x: number; y: number }

/** The space between a text shape's box and its words. It stays the same at every size (ShapeNode TEXT_PAD). */
const TEXT_PAD = { x: 10, y: 8 };
/** The limits a saved text size has (canvas-shape.ts, ShapeNode). */
const FONT_SCALE = { min: 0.2, max: 20 };
/** The longest side of a group never gets shorter than this, so it can still be grabbed. */
const MIN_SIDE = 24;

const styleOf = (n: Node): CanvasShapeStyle => (n.data as CanvasShapeNodeData).style ?? {};
const isText = (n: Node) => (n.data as CanvasShapeNodeData).shape === "text";

export function cornerPoint(box: Rect, corner: Corner): Point {
  return { x: corner.endsWith("e") ? box.x + box.w : box.x, y: corner.startsWith("s") ? box.y + box.h : box.y };
}

const OPPOSITE: Record<Corner, Corner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };
/** The corner that stays where it is. */
export const anchorOf = (box: Rect, corner: Corner): Point => cornerPoint(box, OPPOSITE[corner]);

/** How many times bigger the group gets when the corner is dragged by `moved`, within what its parts allow. */
export function scaleFor(shapes: readonly Node[], box: Rect, corner: Corner, moved: Point): number {
  const from = cornerPoint(box, corner);
  const still = anchorOf(box, corner);
  const v = { x: from.x - still.x, y: from.y - still.y };
  const asked = 1 + (moved.x * v.x + moved.y * v.y) / (v.x * v.x + v.y * v.y || 1);
  const fonts = shapes.filter(isText).map((n) => styleOf(n).fontScale ?? 1);
  const min = Math.max(MIN_SIDE / Math.max(box.w, box.h, 1), ...fonts.map((f) => FONT_SCALE.min / f));
  const max = Math.min(Infinity, ...fonts.map((f) => FONT_SCALE.max / f));
  // A group that is already past a limit may stay as it is, never jump.
  return Math.max(Math.min(1, min), Math.min(Math.max(1, max), asked));
}

/** Each shape `scale` times its size, seen from `still`: React Flow's changes, and the new style of each text. */
export function scaleShapes(shapes: readonly Node[], still: Point, scale: number): { changes: NodeChange<Node>[]; styles: Map<string, CanvasShapeStyle> } {
  const changes: NodeChange<Node>[] = [];
  const styles = new Map<string, CanvasShapeStyle>();
  for (const n of shapes) {
    const r = nodeRect(n);
    // For a text it is the words that scale; the space around them does not.
    const pad = isText(n) ? TEXT_PAD : { x: 0, y: 0 };
    const position = { x: still.x + (r.x + pad.x - still.x) * scale - pad.x, y: still.y + (r.y + pad.y - still.y) * scale - pad.y };
    const dimensions = { width: (r.w - pad.x * 2) * scale + pad.x * 2, height: (r.h - pad.y * 2) * scale + pad.y * 2 };
    changes.push({ id: n.id, type: "position", position }, { id: n.id, type: "dimensions", dimensions, setAttributes: true });
    if (isText(n)) styles.set(n.id, { ...styleOf(n), fontScale: (styleOf(n).fontScale ?? 1) * scale });
  }
  return { changes, styles };
}
