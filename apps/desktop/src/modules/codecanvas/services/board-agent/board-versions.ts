import type { Edge, Node } from "@xyflow/react";
import type { DrawApplication } from "../agent-draw/canvas-draw-runtime";
import type { BoardConversation, BoardShelf, BoardTurnRecord } from "./board-agent-store";
import { drawingsOnBoard, recordIds } from "./board-draw";

/**
 * The versions of the drawings on a Board. A drawing lands at once; what it takes the place of goes on a shelf, with
 * every change the user made to it by hand. Undo, and going back to an earlier version, swap what is on the Board
 * with what is on a shelf, so nothing is ever drawn a second time.
 */

type Turns = BoardConversation["turns"];

/** The newest ones that can come back. They live in localStorage, and one is up to about 50 KB. */
const SHELVES = 12;

export interface BoardSwap {
  turns: Turns;
  application: DrawApplication;
}

function shelve(ids: Iterable<string>, nodes: readonly Node[], edges: readonly Edge[]): BoardShelf {
  const wanted = new Set(ids);
  return {
    nodes: nodes.filter((n) => wanted.has(n.id)).map((n) => ({ ...n, selected: false, dragging: false })),
    edges: edges.filter((e) => wanted.has(e.source) || wanted.has(e.target)),
  };
}

function trim(turns: Turns): Turns {
  const full = Object.keys(turns).filter((id) => turns[id].shelf);
  const old = new Set(full.slice(0, Math.max(0, full.length - SHELVES)));
  return Object.fromEntries(Object.entries(turns).map(([id, record]) => [id, old.has(id) ? { ...record, shelf: undefined } : record]));
}

/** The records after a new drawing: it is on the Board, and each drawing it changed goes on a shelf. */
export function recordDrawing(
  conversation: BoardConversation, turnId: string, created: readonly string[], removed: readonly string[], nodes: readonly Node[], edges: readonly Edge[],
): Turns {
  const gone = new Set(removed);
  const changed = drawingsOnBoard(conversation, nodes).filter((d) => d.ids.some((id) => gone.has(id)));
  const turns: Turns = { ...conversation.turns };
  for (const d of changed) {
    turns[d.turnId] = { ...turns[d.turnId], ids: [], shelf: shelve(d.ids, nodes, edges) };
    for (const id of d.ids) gone.delete(id);
  }
  // What is left was the user's own.
  turns[turnId] = {
    ids: recordIds(created, removed, conversation, nodes),
    state: "drawn",
    from: changed.map((d) => d.turnId),
    ...(gone.size > 0 ? { took: shelve(gone, nodes, edges) } : {}),
  };
  return trim(turns);
}

/** The first drawing a version comes from. */
function rootOf(turns: Turns, turnId: string): string {
  let id = turnId;
  const seen = new Set<string>();
  while (!seen.has(id)) {
    seen.add(id);
    const before = turns[id]?.from?.[0];
    if (before && turns[before]) id = before;
  }
  return id;
}

/** All versions of the same drawing, oldest first. */
export function versionsOf(turns: Turns, turnId: string): string[] {
  const root = rootOf(turns, turnId);
  return Object.keys(turns).filter((id) => rootOf(turns, id) === root);
}

/** Swaps drawings on the Board with drawings on a shelf. `nodes` and `edges` are the whole canvas. */
function swap(before: Turns, off: readonly string[], on: readonly string[], nodes: readonly Node[], edges: readonly Edge[]): BoardSwap {
  const turns: Turns = { ...before };
  const remove = new Set<string>();
  const add = new Map<string, Node>();
  const wires = new Map<string, Edge>();
  const put = (shelf: BoardShelf | undefined) => {
    for (const n of shelf?.nodes ?? []) add.set(n.id, n);
    for (const e of shelf?.edges ?? []) wires.set(e.id, e);
  };
  for (const id of off) {
    const record = turns[id];
    turns[id] = { ...record, ids: [], shelf: shelve(record.ids, nodes, edges) };
    for (const nodeId of record.ids) remove.add(nodeId);
    put(record.took);
  }
  for (const id of on) {
    const { shelf, ...record } = turns[id];
    if (!shelf) continue;
    put(shelf);
    const took = record.took ? record.took.nodes.map((n) => n.id) : [];
    for (const nodeId of took) {
      remove.add(nodeId);
      add.delete(nodeId);
    }
    turns[id] = { ...record, ids: shelf.nodes.map((n) => n.id), state: "drawn" };
  }
  const live = new Set(nodes.map((n) => n.id));
  const added = [...add.values()].filter((n) => !live.has(n.id) || remove.has(n.id));
  const after = new Set([...[...live].filter((id) => !remove.has(id)), ...added.map((n) => n.id)]);
  const kept = new Set(edges.filter((e) => !remove.has(e.source) && !remove.has(e.target)).map((e) => e.id));
  const joined = [...wires.values()].filter((e) => !kept.has(e.id) && after.has(e.source) && after.has(e.target));
  const createdIds = added.map((n) => n.id);
  const batchId = `board-swap-${on[0] ?? off[0]}`;
  return {
    turns: trim(turns),
    application: {
      nodes: added, edges: joined, patches: [], removeIds: [...remove].filter((id) => live.has(id)), draft: false, batchId, createdIds, edgeIds: joined.map((e) => e.id),
      receipt: { batchId, mode: "ops", created: createdIds.length, connectors: joined.length, updated: 0, deleted: remove.size, rejected: [], draft: false, createdIds },
    },
  };
}

const isOnBoard = (record: BoardTurnRecord | undefined, live: ReadonlySet<string>) => record?.state === "drawn" && record.ids.some((id) => live.has(id));

/** Only the last thing that happened can be undone, and only when what it replaced is still there to put back. */
export function canUndo(turns: Turns, turnId: string): boolean {
  const last = Object.keys(turns).findLast((id) => turns[id].state === "drawn");
  return last === turnId && !turns[turnId].shelf && (turns[turnId].from ?? []).every((id) => turns[id]?.shelf);
}

/** Takes the newest drawing off the Board and puts back what was there before it. */
export function undoDrawing(turns: Turns, turnId: string, nodes: readonly Node[], edges: readonly Edge[]): BoardSwap | null {
  if (!canUndo(turns, turnId)) return null;
  const result = swap(turns, [turnId], turns[turnId].from ?? [], nodes, edges);
  result.turns[turnId] = { ...result.turns[turnId], state: "discarded" };
  return result;
}

/** Takes a drawing off the Board, also when it is not the newest one. It can come back. */
export function dropDrawing(turns: Turns, turnId: string, nodes: readonly Node[], edges: readonly Edge[]): BoardSwap | null {
  if (!turns[turnId]?.ids.length) return null;
  const result = swap(turns, [turnId], [], nodes, edges);
  result.turns[turnId] = { ...result.turns[turnId], state: "discarded" };
  return result;
}

/** The versions that make room when this one comes back. */
export function inTheWayOf(turns: Turns, turnId: string, nodes: readonly Node[]): string[] {
  const live = new Set(nodes.map((n) => n.id));
  const same = new Set(versionsOf(turns, turnId));
  return Object.keys(turns).filter((id) => id !== turnId && isOnBoard(turns[id], live)
    && (same.has(id) || turns[id].from?.includes(turnId) || turns[turnId].from?.includes(id)));
}

/** Puts a version from the shelf on the Board, in the place of the one that is there. */
export function bringBack(turns: Turns, turnId: string, nodes: readonly Node[], edges: readonly Edge[]): BoardSwap | null {
  if (!turns[turnId]?.shelf) return null;
  return swap(turns, inTheWayOf(turns, turnId, nodes), [turnId], nodes, edges);
}
