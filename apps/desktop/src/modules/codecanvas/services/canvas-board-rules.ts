import type { Edge, Node } from "@xyflow/react";
import type { DrawApplication } from "./agent-draw/canvas-draw-runtime";
import { nearestFrameId } from "./canvas-active-frame";
import { focusedBoard } from "./canvas-board-space";
import { canvasSpaceFocusStore } from "./canvas-space-focus-store";
import { canAddFrame, frameIdOf, frameTitleOf, framesInOrder, isBoardFrame, isFrameNode } from "./canvas-frames";

/**
 * A Board holds drawings only. No window (terminal, agent, note, browser…) and no other Space goes in it, and
 * while it is in Focus nothing outside it shows. `boardRefuses` (canvas-frames.ts) is the test every way in asks:
 * a new node, a drop, "move to Space", an agent's spawn, and opening a saved canvas.
 */

/** Where a window goes instead of Board `frameId`: that Space itself when it is not a Board, else the nearest other. */
export function windowSpaceFor(nodes: readonly Node[], frameId: string): string | null {
  const frame = nodes.find((n) => n.id === frameId && isFrameNode(n));
  if (!frame) return null;
  if (!isBoardFrame(frame)) return frameId;
  return nearestFrameId(framesInOrder(nodes).filter((f) => !isBoardFrame(f)), frame);
}

export interface BoardAddRule {
  text: string;
  /** No Space can take a window: every one is a Board and the Space limit is reached. */
  blocked: boolean;
}

/** What the Add panel says on a Board about everything that is not a drawing. Null on a plain Space. */
export function boardAddRule(nodes: readonly Node[], frameId: string): BoardAddRule | null {
  if (!nodes.some((n) => n.id === frameId && isBoardFrame(n))) return null;
  const home = nodes.find((n) => n.id === windowSpaceFor(nodes, frameId));
  if (home) return { text: `A board holds drawings only. Other items open in ${frameTitleOf(home) || "another Space"}.`, blocked: false };
  if (canAddFrame(nodes)) return { text: "A board holds drawings only. Other items open in a new Space.", blocked: false };
  return { text: "A board holds drawings only, and all Spaces are boards. Delete one to add other items.", blocked: true };
}

/** Everything that is not on the Board in Focus: hidden, so no neighbour shows at its edge. Empty on a plain Space. */
export function outsideBoard(nodes: readonly Node[], focusFrameId: string | null): string[] {
  if (!focusedBoard(nodes, focusFrameId)) return [];
  return nodes.filter((n) => n.id !== focusFrameId && frameIdOf(n) !== focusFrameId).map((n) => n.id);
}

/** The wires with an end outside the Board in Focus. */
export function edgesOutsideBoard(nodes: readonly Node[], edges: readonly Edge[], focusFrameId: string | null): string[] {
  const outside = new Set(outsideBoard(nodes, focusFrameId));
  return outside.size === 0 ? [] : edges.filter((e) => outside.has(e.source) || outside.has(e.target)).map((e) => e.id);
}

/**
 * What an agent draws while a Board is in Focus belongs to that Board. A diagram brings its own Space; inside a
 * Board that Space is left out and its shapes join the Board. An edit of a diagram that already has its Space keeps it.
 */
export function drawOnFocusedBoard(nodes: readonly Node[], app: DrawApplication, focusFrameId = canvasSpaceFocusStore.get().frameId): DrawApplication {
  const board = focusedBoard(nodes, focusFrameId);
  if (!board) return app;
  const known = new Set(nodes.map((n) => n.id));
  const dropped = new Set(app.nodes.filter((n) => isFrameNode(n) && !known.has(n.id)).map((n) => n.id));
  const createdIds = app.createdIds.filter((id) => !dropped.has(id));
  return {
    ...app,
    nodes: app.nodes
      .filter((n) => !dropped.has(n.id))
      .map((n) => {
        const own = frameIdOf(n);
        return n.type === "shape" && (!own || dropped.has(own)) ? { ...n, data: { ...n.data, frameId: board.id } } : n;
      }),
    createdIds,
    receipt: { ...app.receipt, created: app.receipt.created - dropped.size, createdIds },
  };
}
