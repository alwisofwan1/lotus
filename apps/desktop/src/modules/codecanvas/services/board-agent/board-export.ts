import { getBezierPath, type Edge, type Node } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../../types/canvas";
import { getFloatingEdgeParams } from "../canvas-floating-edge";
import { roughSeedFromId, strokeDashArray } from "../canvas-rough";
import { buildShapeRoughPaths } from "../canvas-shape-look";
import { SHAPE_DEFAULTS, normalizeShapeStrokeWidth } from "../shape-defaults";
import { boundsOf, nodeRect, type Rect } from "./board-shapes";

/**
 * What a picture of the Board is made of (mockups/canvas-board-export.html). One description, painted twice: as SVG,
 * which the user also sees before it is saved, and on a canvas for PNG. Pure: measuring text is given.
 */

/** `none` and `pale` have no paper: dark lines for a white place, or the Board's own light ones for a dark place. */
export type Paper = "dark" | "light" | "none" | "pale";
export type PictureKind = "png" | "svg";
/** Around the drawing, on every side. */
export const PAD = 48;
export const PAPER: Record<Paper, string | null> = { dark: "#17161b", light: "#f3f1ec", none: null, pale: null };

export interface Stroke {
  d: string;
  stroke: string | null;
  width: number;
  dash?: string;
  fill: string | null;
}
/** One line of text: `x` is its left edge, `y` its baseline. */
export interface TextLine {
  text: string;
  x: number;
  y: number;
  px: number;
  family: string;
  weight: number;
  colour: string;
}
export interface Piece {
  id: string;
  /** Where it stands; everything in it counts from here. */
  box: Rect;
  /** Degrees, around its middle. */
  turn: number;
  opacity: number;
  strokes: Stroke[];
  lines: TextLine[];
  page?: { html: string; title: string };
  /** A picture on the Board: its asset. */
  asset?: string;
}
export interface Scene {
  pieces: Piece[];
  /** With the room around it. */
  box: Rect;
}

/** The words of a shape as they stand in it: from board-export-text.ts. */
export interface Measure {
  label: (node: Node) => TextLine[];
  /** A name on the edge of a box. */
  tag: (text: string) => { w: number; h: number; line: TextLine } | null;
}

const WIRE_INK = "#f1f3f5";
const NAME_GROUND = "rgba(12, 10, 18, 0.82)";
const roundBox = (x: number, y: number, w: number, h: number, r: number) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
const moved = (line: TextLine, x: number, y: number): TextLine => ({ ...line, x: line.x + x, y: line.y + y });

function pieceOf(node: Node, measure: Measure): Piece {
  const { shape, text, areaLabel, angle, points, style, imageAssetUri } = node.data as CanvasShapeNodeData;
  const box = nodeRect(node);
  const piece: Piece = { id: node.id, box, turn: angle ?? 0, opacity: (style?.opacity ?? 100) / 100, strokes: [], lines: [] };
  if (shape === "page") return { ...piece, turn: 0, opacity: 1, page: { html: text ?? "", title: areaLabel ?? "Page" } };
  if (shape === "image") return { ...piece, asset: imageAssetUri };
  const outline = style?.strokeColor ?? SHAPE_DEFAULTS.strokeColor;
  const dash = strokeDashArray(style?.strokeStyle, normalizeShapeStrokeWidth(style?.strokeWidth, SHAPE_DEFAULTS.strokeWidth));
  const none = (colour: string | undefined) => (!colour || colour === "none" || colour === "transparent" ? null : colour);
  piece.strokes = buildShapeRoughPaths(shape, box.w, box.h, roughSeedFromId(node.id), style, points)
    .map((it) => ({ d: it.d, stroke: none(it.stroke), width: it.strokeWidth, fill: none(it.fill), ...(dash && it.stroke === outline ? { dash } : {}) }))
    .filter((it) => it.stroke || it.fill);
  const linear = shape === "arrow" || shape === "line" || shape === "draw";
  if (!linear && text?.trim()) piece.lines = measure.label(node);
  const tag = !linear && shape !== "text" && areaLabel ? measure.tag(areaLabel) : null;
  if (tag) {
    piece.strokes.push({ d: roundBox(13, -13, tag.w, tag.h, 6), stroke: null, width: 0, fill: NAME_GROUND });
    piece.lines.push(moved(tag.line, 13, -13));
  }
  return piece;
}

/** An arrow the agent drew between two shapes, as CanvasWireEdge draws it. */
function wireOf(edge: Edge, from: Rect, to: Rect, measure: Measure): Piece {
  const rect = (r: Rect) => ({ x: r.x, y: r.y, width: r.w, height: r.h });
  const ends = getFloatingEdgeParams(rect(from), rect(to));
  const [d, midX, midY] = getBezierPath(ends);
  const strokes: Stroke[] = [{ d, stroke: WIRE_INK, width: 2, fill: null }];
  if (edge.markerEnd) {
    const [dx, dy] = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[ends.targetPosition];
    const [x, y] = [ends.targetX, ends.targetY];
    const at = (back: number, side: number) => `${x - dx * back - dy * side} ${y - dy * back + dx * side}`;
    strokes.push({ d: `M${at(7, -5.6)}L${x} ${y}L${at(7, 5.6)}Z`, stroke: WIRE_INK, width: 1.4, fill: WIRE_INK });
  }
  const tag = typeof edge.label === "string" && edge.label ? measure.tag(edge.label) : null;
  const [left, top] = tag ? [midX - tag.w / 2, midY - tag.h / 2] : [0, 0];
  if (tag) strokes.push({ d: roundBox(left, top, tag.w, tag.h, 5), stroke: null, width: 0, fill: NAME_GROUND });
  return { id: edge.id, box: { x: 0, y: 0, w: 0, h: 0 }, turn: 0, opacity: 1, strokes, lines: tag ? [moved(tag.line, left, top)] : [] };
}

/** The room a turned shape takes. */
function roomOf({ box, turn }: Piece): Rect {
  if (!turn) return box;
  const a = (turn * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  const [w, h] = [box.w * c + box.h * s, box.w * s + box.h * c];
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** These shapes and the arrows between them, in paint order. Null when there is nothing to see. */
export function sceneOf(nodes: readonly Node[], edges: readonly Edge[], measure: Measure): Scene | null {
  const shapes = nodes.filter((n) => n.type === "shape");
  const pieces = shapes.map((n) => pieceOf(n, measure));
  const box = boundsOf(pieces.map(roomOf));
  if (!box || box.w <= 0 || box.h <= 0) return null;
  const at = new Map(shapes.map((n) => [n.id, nodeRect(n)]));
  const wires = edges.flatMap((e) => {
    const [from, to] = [at.get(e.source), at.get(e.target)];
    return from && to ? [wireOf(e, from, to, measure)] : [];
  });
  return { pieces: [...wires, ...pieces], box: { x: Math.floor(box.x) - PAD, y: Math.floor(box.y) - PAD, w: Math.ceil(box.w) + 2 * PAD, h: Math.ceil(box.h) + 2 * PAD } };
}

/** WebKit gives an empty picture for a canvas that is too large. */
const MAX_SIDE = 14_000;
const MAX_AREA = 80_000_000;
/** The scale of a PNG: what was asked for, or as much of it as fits. */
export function pngScale({ w, h }: Pick<Rect, "w" | "h">, wanted: number): number {
  return Math.min(wanted, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
}
export const pngSize = (box: Pick<Rect, "w" | "h">, wanted: number): [number, number] => {
  const k = pngScale(box, wanted);
  return [Math.round(box.w * k), Math.round(box.h * k)];
};
