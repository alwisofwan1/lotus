import type { Node } from "@xyflow/react";

/**
 * Selection elevation policy. ReactFlow's own `elevateNodesOnSelect` bumps EVERY selected node to
 * z≈1000, which breaks the whiteboard's contract that paint order is governed purely by array
 * position (canvas-node-order.ts): a selected rectangle jumps above the text drawn on top of it,
 * so the text visibly "sinks" and its hit area is swallowed. The prop is therefore always false
 * on <ReactFlow>, and this policy reimplements the useful half per node type:
 *
 *   • `shape` nodes NEVER elevate — array order is their only stacking truth.
 *   • `frame` nodes always paint below everything, wires included: a Frame is the ground its members lie on.
 *     Raised or later in the array it would cover them ("send to back" puts a shape before its Frame).
 *   • Other (windowed) nodes elevate to 1000 while selected, when the setting is on.
 *
 * Pure; preserves object identity for nodes whose zIndex is already correct so the injector's
 * identity-preservation (drag perf) carries through.
 */

const ELEVATED_Z = 1000;
const GROUND_Z = -1;

export function applySelectionElevation(nodes: Node[], elevateOnSelect: boolean): Node[] {
  return nodes.map((node) => {
    const wanted = node.type === "frame" ? GROUND_Z : elevateOnSelect && node.selected && node.type !== "shape" ? ELEVATED_Z : 0;
    const current = node.zIndex ?? 0;
    if (current === wanted) return node;
    if (wanted === 0) {
      const rest = { ...node };
      delete rest.zIndex;
      return rest;
    }
    return { ...node, zIndex: wanted };
  });
}

/**
 * The Board in Focus is the paper, not a thing on it: a click, a marquee or Delete never takes it, or its box
 * would be selected, moved or deleted along with the drawings. Same array when no Board is in Focus.
 */
export function settleFocusedBoard(nodes: Node[], boardId: string | null): Node[] {
  if (!boardId) return nodes;
  return nodes.map((node) => (node.id === boardId ? { ...node, selected: false, selectable: false, draggable: false, deletable: false, focusable: false } : node));
}
