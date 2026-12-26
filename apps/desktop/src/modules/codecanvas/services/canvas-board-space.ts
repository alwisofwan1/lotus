import type { Node } from "@xyflow/react";
import { frameBounds, appendEmptyFrameAt } from "./canvas-frame-switcher";
import { MAX_FRAMES, canAddFrame, frameIdOf, frameMembers, frameTitleOf, framesInOrder, isBoardFrame, isFrameNode } from "./canvas-frames";
import { frameBoxAround } from "./canvas-frame-geometry";
import { frameBoxOf } from "./canvas-frame-space";

/**
 * A Board (mockups/canvas-board.html): a Space to draw in. It is an ordinary Frame with `data.board`, so chips,
 * the Overview, colours and delete work as they do for any Space. Three things differ: it opens with no
 * placeholder and with the tool rail, what is drawn in it belongs to it, and nothing in it is ever tiled.
 */

const AUTO_SPACE_TITLE = /^(?:Space|Frame) \d+$/;

export const BOARD_LIMIT_REASON = `All ${MAX_FRAMES} Spaces are in use. Delete one to add a board.`;

/** "Board", then "Board 2", "Board 3"… */
export function nextBoardTitle(nodes: readonly Node[]): string {
  let max = 0;
  for (const f of framesInOrder(nodes)) {
    const match = /^Board(?: (\d+))?$/.exec(frameTitleOf(f));
    if (match) max = Math.max(max, Number(match[1] ?? 1));
  }
  return max === 0 ? "Board" : `Board ${max + 1}`;
}

/** An empty plain Space becomes the Board itself, so no empty Space is left behind. */
export function canBecomeBoard(nodes: readonly Node[], frameId: string): boolean {
  const frame = nodes.find((n) => n.id === frameId && isFrameNode(n));
  return Boolean(frame) && !isBoardFrame(frame!) && frameMembers(nodes, frameId).length === 0;
}

/** Why "Board" cannot be added from this Space, or null when it can. */
export function boardBlockReason(nodes: readonly Node[], frameId: string): string | null {
  return canAddFrame(nodes) || canBecomeBoard(nodes, frameId) ? null : BOARD_LIMIT_REASON;
}

/** Turn a Space into a Board. A name the user typed stays; an automatic one becomes "Board". */
export function markAsBoard(nodes: readonly Node[], frameId: string): Node[] {
  const title = nextBoardTitle(nodes);
  return nodes.map((n) => {
    if (n.id !== frameId || !isFrameNode(n)) return n;
    return { ...n, data: { ...n.data, board: true, ...(AUTO_SPACE_TITLE.test(frameTitleOf(n)) ? { title } : {}) } };
  });
}

/** A new Board in the free space nearest `centre`. Unchanged copy at the Space limit. */
export function appendBoardAt(nodes: readonly Node[], frameId: string, centre: { x: number; y: number }): Node[] {
  return markAsBoard(appendEmptyFrameAt(nodes, frameId, centre), frameId);
}

/** The Board in Focus, if the Space in Focus is one. */
export function focusedBoard(nodes: readonly Node[], focusFrameId: string | null): Node | undefined {
  return focusFrameId ? nodes.find((n) => n.id === focusFrameId && isBoardFrame(n)) : undefined;
}

/** A shape drawn or pasted while a Board is in Focus belongs to it, wherever the camera is. */
export function shapeOnFocusedBoard(nodes: readonly Node[], node: Node, focusFrameId: string | null): Node {
  if (node.type !== "shape" || frameIdOf(node)) return node;
  const board = focusedBoard(nodes, focusFrameId);
  return board ? { ...node, data: { ...node.data, frameId: board.id } } : node;
}

/** What the camera frames for a Space with nothing to tile. A Board shows every drawing, also past its edge. */
export function untiledFrameBounds(nodes: readonly Node[], frame: Node): { x: number; y: number; width: number; height: number } {
  if (!isBoardFrame(frame)) return frameBounds(frame);
  const box = frameBoxAround([frame, ...frameMembers(nodes, frame.id)].map(frameBoxOf));
  return { x: box.x, y: box.y, width: box.w, height: box.h };
}
