import type { Edge, Node } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../../types/canvas";
import type { DrawApplication } from "../agent-draw/canvas-draw-runtime";
import { shapeNode } from "../canvas-node-factory";
import { applyEdits } from "./board-page";
import type { BoardDrawing } from "./board-reply";
import { boundsOf, nodeRect } from "./board-shapes";

export const isPageNode = (node: Node): boolean => node.type === "shape" && (node.data as CanvasShapeNodeData).shape === "page";

/** The page an answer changes: the one it names, or the only page there is. */
export function pageToChange(drawing: BoardDrawing, replaced: readonly Node[], board: readonly Node[]): Node | null {
  const named = replaced.find(isPageNode);
  if (named || drawing.kind !== "edit") return named ?? null;
  const pages = board.filter(isPageNode);
  return pages.length === 1 ? pages[0] : null;
}

/** Where a page goes: in the place of what it takes the place of, else null for a free place. */
export function pagePlace(replaced: readonly Node[]): { x: number; y: number } | null {
  const box = boundsOf(replaced.map(nodeRect));
  return box && { x: Math.round(box.x), y: Math.round(box.y) };
}

/**
 * A page as it lands on the Board. A new version of a page keeps the page's node, so the frame stays loaded and only
 * what differs moves. The version before it goes on a shelf, like any drawing (board-versions.ts).
 */
export function buildPageDraw(input: {
  drawing: BoardDrawing;
  boardId: string;
  anchor: { x: number; y: number };
  replaced: readonly Node[];
  board: readonly Node[];
  edges: readonly Edge[];
  makeId: () => string;
}): DrawApplication | { error: string } {
  const { drawing, boardId, replaced } = input;
  const before = pageToChange(drawing, replaced, input.board);
  const page = drawing.shapes[0];
  let node: Node;
  if (drawing.kind === "edit") {
    const html = before && applyEdits((before.data as CanvasShapeNodeData).text ?? "", drawing.edits ?? []);
    if (!before || html === null) return { error: "the change does not fit the page" };
    node = { ...before, data: { ...before.data, text: html } };
  } else if (!page?.text?.trim()) {
    return { error: "the page is empty" };
  } else if (before) {
    const style = { ...before.style, width: page.w, height: page.h };
    node = { ...before, width: page.w, height: page.h, style, data: { ...before.data, text: page.text, areaLabel: drawing.title } };
  } else {
    const made = shapeNode({ id: input.makeId(), position: input.anchor, shape: "page", text: page.text, areaLabel: drawing.title, size: { w: page.w, h: page.h } });
    node = { ...made, data: { ...made.data, frameId: boardId } };
  }
  const removeIds = [...new Set([...(before ? [before.id] : []), ...replaced.map((n) => n.id)])];
  const gone = new Set(removeIds.filter((id) => id !== node.id));
  const edges = before ? input.edges.filter((e) => (e.source === node.id || e.target === node.id) && !gone.has(e.source) && !gone.has(e.target)) : [];
  const batchId = `board-page-${node.id}`;
  const createdIds = [node.id];
  return {
    nodes: [node], edges, patches: [], removeIds, draft: false, batchId, createdIds, edgeIds: edges.map((e) => e.id),
    receipt: { batchId, mode: "ops", created: 1, connectors: 0, updated: 0, deleted: gone.size, rejected: [], draft: false, createdIds },
  };
}
