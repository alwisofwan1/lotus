import type { Edge, Node } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../types/canvas";
import { duplicateShapes } from "./canvas-duplicate";
import { groupsOf } from "./canvas-shape-groups";
import { nodeRect } from "./board-agent/board-shapes";

export interface ShapeCopy {
  nodes: Node[];
  /** The wires between two copied shapes. A wire to anything else is not copied. */
  edges: Edge[];
}

/** The chosen shapes with the wires between them, as they are now. */
export function takeShapes(nodes: readonly Node[], edges: readonly Edge[], ids: ReadonlySet<string>): ShapeCopy {
  const taken = nodes.filter((n) => n.type === "shape" && ids.has(n.id));
  const kept = new Set(taken.map((n) => n.id));
  // A part copied out of a group is not in that group: only a group that is copied whole stays one.
  const broken = new Set(nodes.filter((n) => !kept.has(n.id)).flatMap(groupsOf));
  const whole = taken.map((n) => (groupsOf(n).some((id) => broken.has(id)) ? { ...n, data: { ...n.data, shapeGroups: groupsOf(n).filter((id) => !broken.has(id)) } } : n));
  return { nodes: whole, edges: edges.filter((e) => kept.has(e.source) && kept.has(e.target)) };
}

export interface PlaceOptions {
  newId: () => string;
  /** Canvas px from the original. */
  offset: number;
  /** The Board the copies belong to. Absent: the one the originals are in. */
  boardId?: string;
  /** Put the middle of the copies here instead of beside the originals. */
  centre?: { x: number; y: number };
}

/** New shapes and new wires with the same look, wired to each other as the originals are. */
export function placeShapes(copy: ShapeCopy, { newId, offset, boardId, centre }: PlaceOptions): ShapeCopy {
  const copies = duplicateShapes(copy.nodes, { newId, offset });
  const idOf = new Map(copy.nodes.map((n, i) => [n.id, copies[i].id]));
  let dx = 0;
  let dy = 0;
  if (centre && copies.length > 0) {
    const boxes = copies.map(nodeRect);
    const mid = (from: number[], to: number[]) => (Math.min(...from) + Math.max(...to)) / 2;
    dx = centre.x - mid(boxes.map((b) => b.x), boxes.map((b) => b.x + b.w));
    dy = centre.y - mid(boxes.map((b) => b.y), boxes.map((b) => b.y + b.h));
  }
  return {
    nodes: copies.map((n) => ({
      ...n,
      position: { x: n.position.x + dx, y: n.position.y + dy },
      ...(boardId ? { data: { ...n.data, frameId: boardId } } : {}),
    })),
    edges: copy.edges.map((e) => ({ ...e, id: newId(), source: idOf.get(e.source)!, target: idOf.get(e.target)!, selected: false })),
  };
}

/** What another app gets when the copy is pasted there: the words in the shapes. */
export function wordsOf(copy: ShapeCopy): string {
  const words = copy.nodes.map((n) => (n.data as CanvasShapeNodeData).text?.trim()).filter(Boolean);
  return words.length > 0 ? words.join("\n") : "Lotus drawing";
}
