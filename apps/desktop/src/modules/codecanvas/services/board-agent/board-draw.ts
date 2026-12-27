import type { Edge, Node } from "@xyflow/react";
import { buildDrawApplication, STREAM_CLASS, type DrawApplication } from "../agent-draw/canvas-draw-runtime";
import { frameIdOf } from "../canvas-frames";
import { groupsOf } from "../canvas-shape-groups";
import type { BoardConversation } from "./board-agent-store";
import type { PagePart } from "./board-page";
import type { BoardContext } from "./board-prompt";
import type { BoardDrawing } from "./board-reply";
import { boundsOf, shapesBounds, shapesOfNodes, shapesToOps, type MeasureText, type Rect } from "./board-shapes";

const GAP = 80;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w + GAP / 2 && a.x + a.w + GAP / 2 > b.x && a.y < b.y + b.h + GAP / 2 && a.y + a.h + GAP / 2 > b.y;
const snap = (n: number) => Math.round(n / 10) * 10;

/** Where a new drawing goes: the middle of what the user sees, or right of everything when that place is taken. */
export function placeDrawing(size: { w: number; h: number }, taken: readonly Rect[], view: Rect): { x: number; y: number } {
  const middle = { x: snap(view.x + (view.w - size.w) / 2), y: snap(view.y + (view.h - size.h) / 2) };
  const all = boundsOf(taken);
  if (!all || !taken.some((r) => overlaps({ ...middle, ...size }, r))) return middle;
  return { x: snap(all.x + all.w + GAP), y: snap(all.y) };
}

export const boardShapeNodes = (nodes: readonly Node[], boardId: string): Node[] => nodes.filter((n) => n.type === "shape" && frameIdOf(n) === boardId);

/**
 * Which drawing each shape on the Board belongs to, newest claim first: a drawing that was changed later keeps no
 * shapes. "D1", "D2"… count the drawings in the order they were made, so a name means the same in every message.
 */
export function drawingsOnBoard(conversation: BoardConversation, nodes: readonly Node[]): Array<{ ref: string; turnId: string; ids: string[] }> {
  const live = new Set(nodes.map((n) => n.id));
  return Object.entries(conversation.turns)
    .map(([turnId, record], i) => ({ ref: `D${i + 1}`, turnId, record }))
    .reverse()
    .map(({ ref, turnId, record }) => {
      const ids = record.state === "drawn" ? record.ids.filter((id) => live.has(id)) : [];
      for (const id of ids) live.delete(id);
      return { ref, turnId, ids };
    })
    .filter((d) => d.ids.length > 0)
    .reverse();
}

/** The Board as the agent is told about it. */
export function boardContext(input: {
  conversation: BoardConversation;
  nodes: readonly Node[];
  edges: readonly Edge[];
  origin: { x: number; y: number };
  selection: readonly string[];
  /** The part of a selected page the request is about. */
  part?: PagePart | null;
  titleOf: (turnId: string) => string;
  elsewhere: readonly string[];
}): BoardContext {
  const { conversation, nodes, edges, origin, selection } = input;
  const read = (ids: ReadonlySet<string>) => shapesOfNodes(nodes.filter((n) => ids.has(n.id)), edges, origin);
  const drawings = drawingsOnBoard(conversation, nodes);
  const drawn = new Set(drawings.flatMap((d) => d.ids));
  return {
    drawings: drawings.map((d) => {
      const shapes = read(new Set(d.ids));
      return { ref: d.ref, title: shapes.find((s) => s.k === "page")?.title ?? input.titleOf(d.turnId), shapes };
    }),
    loose: read(new Set(nodes.filter((n) => !drawn.has(n.id)).map((n) => n.id))),
    selection: read(new Set(selection)),
    part: input.part ?? null,
    elsewhere: input.elsewhere,
  };
}

/** The shapes a drawing takes the place of. */
export function replacedIds(drawing: BoardDrawing, conversation: BoardConversation, nodes: readonly Node[]): string[] {
  if (!drawing.replace) return [];
  const live = new Set(nodes.map((n) => n.id));
  if (drawing.replace === "selection") return (conversation.selection ?? []).filter((id) => live.has(id));
  return drawingsOnBoard(conversation, nodes).find((d) => d.ref === drawing.replace)?.ids ?? [];
}

/** True when the drawing is written in Board coordinates; a new one starts at 0,0 and is placed. */
export const inBoardCoordinates = (drawing: BoardDrawing): boolean => drawing.add || drawing.replace !== null;

/** Where a new drawing's 0,0 lands, given the free place found for its box. */
export function anchorFor(drawing: BoardDrawing, taken: readonly Rect[], view: Rect): { x: number; y: number } {
  const bounds = shapesBounds(drawing.shapes);
  const size = { w: Math.max(drawing.w ?? 0, bounds?.w ?? 0, 40), h: Math.max(drawing.h ?? 0, bounds?.h ?? 0, 40) };
  return placeDrawing(size, taken, view);
}

/**
 * The groups the new shapes are in. A drawing is one group of its own, so it is picked and moved as one. A changed
 * part goes where the shapes it replaces were, so half a drawing never falls out of its group.
 */
function groupsForDrawing(count: number, replaced: readonly Node[], makeId: () => string): string[] {
  const [first = [], ...others] = replaced.map(groupsOf);
  const differs = first.findIndex((id, i) => others.some((ids) => ids[i] !== id));
  const shared = differs < 0 ? first : first.slice(0, differs);
  if (shared.length > 0) return [...shared];
  return count > 1 ? [makeId()] : [];
}

/** The finished drawing, as it lands on the Board: one group of shapes on the Board, and what they take the place of. */
export function buildBoardDraw(input: {
  drawing: BoardDrawing;
  boardId: string;
  anchor: { x: number; y: number };
  /** The shapes it takes the place of. */
  replaced: readonly Node[];
  measure: MeasureText;
  makeId: () => string;
}): DrawApplication | { error: string } {
  const app = buildDrawApplication(
    { mode: "ops", ops: shapesToOps(input.drawing.shapes, input.measure), draft: false },
    { anchor: input.anchor, existingShapeIds: new Set(), makeId: input.makeId, measure: () => 0, maxOps: Infinity },
  );
  if ("error" in app) return app;
  const shapeGroups = groupsForDrawing(app.nodes.length, input.replaced, input.makeId);
  // It was already seen being drawn, so it must not fade in a second time.
  const still = <T extends { className?: string }>(item: T): T => ({ ...item, className: item.className?.split(" ").filter((c) => c !== STREAM_CLASS).join(" ") });
  return {
    ...app,
    nodes: app.nodes.map((n) => still({ ...n, data: { ...n.data, frameId: input.boardId, ...(shapeGroups.length > 0 ? { shapeGroups } : {}) } })),
    edges: app.edges.map(still),
    removeIds: input.replaced.map((n) => n.id),
  };
}

/** The shapes a new record holds: what was drawn, plus the rest of a drawing it changed only a part of. */
export function recordIds(created: readonly string[], removed: readonly string[], conversation: BoardConversation, nodes: readonly Node[]): string[] {
  const gone = new Set(removed);
  const rest = drawingsOnBoard(conversation, nodes)
    .filter((d) => d.ids.some((id) => gone.has(id)))
    .flatMap((d) => d.ids.filter((id) => !gone.has(id)));
  return [...rest, ...created];
}

/** Screen space the panel (right), the tool rail (left) and the Top Bar take. */
const PANEL_ROOM = 408;
/** What is left of the window. `open`: the panel is there. */
export const freeArea = (width: number, height: number, open: boolean): Rect => ({ x: 66, y: 60, w: Math.max(120, width - 66 - (open ? PANEL_ROOM : 24)), h: Math.max(120, height - 60 - 84) });

/** The camera that shows `rect` inside the free part of the window, or null when it is in view already. */
export function cameraFor(rect: Rect, camera: { x: number; y: number; zoom: number }, free: Rect): { x: number; y: number; zoom: number } | null {
  const left = rect.x * camera.zoom + camera.x;
  const top = rect.y * camera.zoom + camera.y;
  const inView = left >= free.x && top >= free.y && left + rect.w * camera.zoom <= free.x + free.w && top + rect.h * camera.zoom <= free.y + free.h;
  if (inView) return null;
  const zoom = Math.max(0.1, Math.min(camera.zoom, free.w / (rect.w + 40), free.h / (rect.h + 40)));
  return { zoom, x: free.x + free.w / 2 - (rect.x + rect.w / 2) * zoom, y: free.y + free.h / 2 - (rect.y + rect.h / 2) * zoom };
}
