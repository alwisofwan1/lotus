import type { Edge, Node } from "@xyflow/react";
import type { CanvasShapeNodeData, CanvasShapeStyle } from "../../types/canvas";
import { FONT_SIZE_CQH, FONT_SIZE_PX, SHAPE_DEFAULTS, STROKE_COLORS } from "../shape-defaults";

/**
 * The small shape language the Board agent writes, one JSON object per line. The same shapes draw the picture in
 * the panel, the live ink on the Board and, through `shapesToOps`, the real canvas shapes.
 */
export type BoardShapeKind = "rect" | "ellipse" | "diamond" | "text" | "line" | "arrow" | "page";

export interface BoardShape {
  k: BoardShapeKind;
  x: number;
  y: number;
  /** Size of a box. For a line or an arrow: the way from its start to its end, so either can be negative. */
  w: number;
  h: number;
  /** For a page: its HTML. The agent writes a page in a block of its own, never as a shape line. */
  text?: string;
  /** A page's name. */
  title?: string;
  /** Text height in px. */
  size?: number;
  fill?: "soft" | "solid";
  color?: string;
  dash?: boolean;
  id?: string;
  /** An arrow between two shapes of the same drawing, by `id`. */
  from?: string;
  to?: string;
  /** A freehand stroke the user drew: points from 0 to 1 inside the box. Only in pictures of the Board. */
  points?: Array<[number, number]>;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const KINDS = new Set<string>(["rect", "ellipse", "diamond", "text", "line", "arrow"]);
export const INK = { yellow: STROKE_COLORS[1], amber: STROKE_COLORS[2], green: STROKE_COLORS[3], blue: STROKE_COLORS[4], coral: STROKE_COLORS[5] } as const;
const LIMIT = 8000;
const TEXT_SIZE = 14;
/** The canvas pads a text box by this much; without it, text would sit right of and below where it was put. */
const TEXT_PAD = { x: 10, y: 8 };
const TEXT_LINE_HEIGHT = 1.4;

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.max(-LIMIT, Math.min(LIMIT, value)) : null);
const word = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** One shape from untrusted JSON, or null when it cannot be drawn. */
export function readShape(raw: unknown): BoardShape | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const k = word(r.k);
  if (!k || !KINDS.has(k)) return null;
  const from = word(r.from);
  const to = word(r.to);
  const linked = k === "arrow" && from && to && from !== to;
  const x = num(r.x);
  const y = num(r.y);
  if (!linked && (x === null || y === null)) return null;
  const linear = k === "line" || k === "arrow";
  const w = linear ? (num(r.x2) ?? x ?? 0) - (x ?? 0) : num(r.w);
  const h = linear ? (num(r.y2) ?? y ?? 0) - (y ?? 0) : num(r.h);
  const text = typeof r.text === "string" ? r.text.slice(0, 400) : undefined;
  if (k === "text" && !text?.trim()) return null;
  if (!linear && k !== "text" && !((w ?? 0) > 0 && (h ?? 0) > 0)) return null;
  if (linear && !linked && !w && !h) return null;
  const size = num(r.size);
  const color = word(r.color);
  const base: BoardShape = {
    k: k as BoardShapeKind,
    x: x ?? 0,
    y: y ?? 0,
    w: w ?? 0,
    h: h ?? 0,
    ...(text?.trim() ? { text } : {}),
    ...(size ? { size: Math.max(9, Math.min(64, size)) } : {}),
    ...(r.fill === "soft" || r.fill === "solid" ? { fill: r.fill } : {}),
    ...(color && color in INK ? { color } : {}),
    ...(r.dash === true ? { dash: true } : {}),
    ...(word(r.id) ? { id: word(r.id) } : {}),
    ...(linked ? { from, to } : {}),
  };
  return k === "text" ? { ...base, ...textSize(base) } : base;
}

/** About how much room text takes; good enough for a picture and for placing a drawing. */
function textSize(shape: BoardShape): { w: number; h: number } {
  const lines = (shape.text ?? "").split("\n");
  const px = shape.size ?? TEXT_SIZE;
  return { w: Math.round(Math.max(...lines.map((l) => l.length)) * px * 0.55), h: Math.round(lines.length * px * TEXT_LINE_HEIGHT) };
}

const ordered = (s: BoardShape): Rect => ({ x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) });

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export function shapesBounds(shapes: readonly BoardShape[]): Rect | null {
  return boundsOf(resolveArrows(shapes).map(ordered));
}

/** Where the line from the centre of `box` towards (tx, ty) leaves the box. */
function edgePoint(box: Rect, tx: number, ty: number): [number, number] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const t = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** Arrows between two shapes get real end points; one that names a shape not drawn (yet) is left out. */
export function resolveArrows(shapes: readonly BoardShape[]): BoardShape[] {
  const byId = new Map(shapes.filter((s) => s.id && !s.from).map((s) => [s.id!, s]));
  return shapes.flatMap((s) => {
    if (!s.from || !s.to) return [s];
    const a = byId.get(s.from);
    const b = byId.get(s.to);
    if (!a || !b) return [];
    const [ax, ay] = edgePoint(a, b.x + b.w / 2, b.y + b.h / 2);
    const [bx, by] = edgePoint(b, a.x + a.w / 2, a.y + a.h / 2);
    return [{ ...s, x: ax, y: ay, w: bx - ax, h: by - ay }];
  });
}

const DARK_INK = "#1a1a1a";
export const inkOf = (shape: BoardShape): string => (shape.color ? INK[shape.color as keyof typeof INK] : SHAPE_DEFAULTS.strokeColor);
/** Ink for a label: dark on a solid shape. */
export const labelInkOf = (shape: BoardShape): string => (shape.fill === "solid" ? DARK_INK : inkOf(shape));

/** A shape's own label is sized by its height on the canvas. This picks the step nearest `px`, or null if none is close. */
function labelTier(height: number, px: number): NonNullable<CanvasShapeStyle["fontSize"]> | null {
  const near = (Object.keys(FONT_SIZE_CQH) as Array<keyof typeof FONT_SIZE_CQH>)
    .map((tier) => ({ tier, off: ((FONT_SIZE_CQH[tier] / 100) * height) / px }))
    .filter(({ off }) => off >= 0.85 && off <= 1.4)
    .sort((x, y) => Math.abs(x.off - 1) - Math.abs(y.off - 1));
  return near[0]?.tier ?? null;
}

/** Width in px of one line of text at `px` high, in the font the canvas draws it with. */
export type MeasureText = (line: string, px: number) => number;

function textOp(text: string, px: number, at: [number, number], color: string): Record<string, unknown> {
  return {
    op: "create_shape", shape: "text", at, size: [40, 30], text,
    style: { fontFamily: "normal", fontSize: "S", fontScale: px / FONT_SIZE_PX.S, textAlign: "left", strokeColor: color },
  };
}

/** Canvas draw operations for a drawing, its coordinates moved by nothing: the caller's anchor places it. */
export function shapesToOps(shapes: readonly BoardShape[], measure: MeasureText): Array<Record<string, unknown>> {
  const ids = new Set(shapes.filter((s) => s.id && !s.from).map((s) => s.id));
  const seen = new Set<string>();
  const connectors: Array<Record<string, unknown>> = [];
  const ops = shapes.flatMap((s): Array<Record<string, unknown>> => {
    if (s.from && s.to) {
      if (ids.has(s.from) && ids.has(s.to)) connectors.push({ op: "create_connector", from: `$${s.from}`, to: `$${s.to}`, ...(s.text ? { label: s.text } : {}) });
      return [];
    }
    const ink = inkOf(s);
    const px = s.size ?? TEXT_SIZE;
    if (s.k === "text") return [withRef(textOp(s.text!, px, [s.x - TEXT_PAD.x, s.y - TEXT_PAD.y], ink), s, seen)];
    const style: CanvasShapeStyle = {
      strokeColor: ink,
      sloppiness: "architect",
      ...(s.dash ? { strokeStyle: "dashed" } : {}),
      ...(s.fill ? { fill: s.fill === "solid" ? ink : softFill(ink), fillStyle: "solid" } : {}),
    };
    if (s.k === "line" || s.k === "arrow") {
      const box = ordered(s);
      // The canvas makes a box at least 8 px. A smaller line keeps its own size in the middle of that box.
      const w = Math.max(8, box.w);
      const h = Math.max(8, box.h);
      const padX = (w - box.w) / 2;
      const padY = (h - box.h) / 2;
      const end = (x: number, y: number) => [(x - box.x + padX) / w, (y - box.y + padY) / h];
      const points = [end(s.x, s.y), end(s.x + s.w, s.y + s.h)];
      const at = [box.x - padX, box.y - padY];
      return [withRef({ op: "create_shape", shape: s.k, at, size: [w, h], points, style }, s, seen)];
    }
    const shape = s.k === "rect" ? "rectangle" : s.k;
    const box = { op: "create_shape", shape, at: [s.x, s.y], size: [s.w, s.h], style };
    if (!s.text) return [withRef(box, s, seen)];
    const tier = labelTier(s.h, px);
    if (tier && s.fill !== "solid") return [withRef({ ...box, text: s.text, style: { ...style, fontFamily: "normal", fontSize: tier } }, s, seen)];
    const lines = s.text.split("\n");
    const w = Math.max(...lines.map((line) => measure(line, px)));
    const at: [number, number] = [s.x + (s.w - w) / 2 - TEXT_PAD.x, s.y + (s.h - lines.length * px * TEXT_LINE_HEIGHT) / 2 - TEXT_PAD.y];
    return [withRef(box, s, seen), textOp(s.text, px, at, labelInkOf(s))];
  });
  return [...ops, ...connectors];
}

function withRef(op: Record<string, unknown>, shape: BoardShape, seen: Set<string>): Record<string, unknown> {
  if (!shape.id || seen.has(shape.id)) return op;
  seen.add(shape.id);
  return { ...op, ref: `$${shape.id}` };
}

function softFill(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.1)`;
}

export function nodeRect(node: Node): Rect {
  return { x: node.position.x, y: node.position.y, w: node.width ?? node.measured?.width ?? 0, h: node.height ?? node.measured?.height ?? 0 };
}

/** A canvas shape in the Board language, measured from `origin`. For the agent to read, and for its picture. */
export function shapeOfNode(node: Node, origin: { x: number; y: number }): BoardShape | null {
  if (node.type !== "shape") return null;
  const { shape, text, areaLabel, style, points } = node.data as CanvasShapeNodeData;
  const rect = nodeRect(node);
  const x = Math.round(rect.x - origin.x);
  const y = Math.round(rect.y - origin.y);
  const w = Math.round(rect.w);
  const h = Math.round(rect.h);
  if (shape === "page") return { k: "page", x, y, w, h, text: text ?? "", title: areaLabel ?? "Page" };
  const color = Object.entries(INK).find(([, hex]) => hex === style?.strokeColor)?.[0];
  const look = {
    ...(color ? { color } : {}),
    ...(style?.strokeStyle && style.strokeStyle !== "solid" ? { dash: true } : {}),
    ...(style?.fill && style.fill !== "transparent" ? { fill: style.fill === style.strokeColor ? ("solid" as const) : ("soft" as const) } : {}),
  };
  if (shape === "text") {
    const px = Math.round(FONT_SIZE_PX[style?.fontSize ?? SHAPE_DEFAULTS.fontSize] * (style?.fontScale ?? 1));
    if (!text?.trim()) return null;
    return { k: "text", x: x + TEXT_PAD.x, y: y + TEXT_PAD.y, w: Math.max(1, w - TEXT_PAD.x * 2), h: Math.max(1, h - TEXT_PAD.y * 2), text, size: px, ...(color ? { color } : {}) };
  }
  if (shape === "line" || shape === "arrow") {
    const ends = points && points.length >= 2 ? [points[0], points[points.length - 1]] : [[0, 0], [1, 1]];
    const ax = Math.round(x + ends[0][0] * w);
    const ay = Math.round(y + ends[0][1] * h);
    return { k: shape, x: ax, y: ay, w: Math.round(x + ends[1][0] * w) - ax, h: Math.round(y + ends[1][1] * h) - ay, ...(color ? { color } : {}), ...(look.dash ? { dash: true } : {}) };
  }
  if (shape === "draw") return { k: "line", x, y, w, h, points: points ?? [], ...(color ? { color } : {}) };
  return { k: shape === "ellipse" || shape === "diamond" ? shape : "rect", x, y, w, h, ...(text?.trim() ? { text } : {}), ...look };
}

/** Canvas shapes and the wires between them in the Board language, in paint order. */
export function shapesOfNodes(nodes: readonly Node[], edges: readonly Edge[], origin: { x: number; y: number }): BoardShape[] {
  const inside = new Map(nodes.map((n, i) => [n.id, `s${i + 1}`]));
  const wires = edges.filter((e) => inside.has(e.source) && inside.has(e.target));
  const wired = new Set(wires.flatMap((e) => [e.source, e.target]));
  const shapes = nodes.flatMap((n) => {
    const shape = shapeOfNode(n, origin);
    return shape ? [wired.has(n.id) ? { ...shape, id: inside.get(n.id)! } : shape] : [];
  });
  const arrows = wires.map((e): BoardShape => {
    const label = (e.data as { customLabel?: unknown } | undefined)?.customLabel;
    return { k: "arrow", x: 0, y: 0, w: 0, h: 0, from: inside.get(e.source)!, to: inside.get(e.target)!, ...(typeof label === "string" && label ? { text: label } : {}) };
  });
  return [...shapes, ...arrows];
}

/** The line the agent reads for a shape: the same words it writes. */
export function shapeLine(shape: BoardShape): string {
  const { k, x, y, w, h, points, from, to, ...rest } = shape;
  if (k === "page") return JSON.stringify({ k, x, y, w, h, title: rest.title });
  if (from && to) return JSON.stringify({ k, from, to, ...rest });
  if (points) return JSON.stringify({ k: "freehand", x, y, w, h });
  if (k === "line" || k === "arrow") return JSON.stringify({ k, x, y, x2: x + w, y2: y + h, ...rest });
  return JSON.stringify(k === "text" ? { k, x, y, ...rest } : { k, x, y, w, h, ...rest });
}
