import type { Node } from "@xyflow/react";
import { isTiledCanvasNode } from "../canvas-arrange";
import { frameIdOf, frameMembers } from "../canvas-frames";
import { canvasMotionEnabled, holdCanvasSpaceFlip } from "../canvas-motion";
import { canvasSpaceFocusStore } from "../canvas-space-focus-store";
import { springEasing } from "./canvas-spring";
import { captureFlipRects, flipWhenLanded, type FlipRect } from "./space-flip";

/**
 * Maximize / restore / hero swap inside the Space in Focus, on the same FLIP spring as a re-tile
 * (mockups/space-flip-stage.html). The hero grows from its tile; the panes that maximize parks off-screen
 * fade out where they were, and fade back in at their tile on restore (see FlipPlayOptions.stage).
 *
 * Call before the layout is written. Returns `play` to call right after it, or null when this move is not
 * inside the Space in Focus (node focus on the board, motion off): the caller keeps its own glide then.
 */
export function beginSpaceMaximizeMotion(
  nodes: readonly Node[],
  heroId: string,
  /** Read only when this move is a Space maximize. */
  zoomOf: () => number,
  host: ParentNode | null = typeof document === "undefined" ? null : document,
): (() => void) | null {
  if (!host || !canvasMotionEnabled()) return null;
  const spaceFrameId = canvasSpaceFocusStore.get().frameId;
  const hero = nodes.find((n) => n.id === heroId);
  if (!spaceFrameId || !hero || frameIdOf(hero) !== spaceFrameId) return null;

  const ids = [spaceFrameId, ...frameMembers(nodes, spaceFrameId).filter(isTiledCanvasNode).map((n) => n.id)];
  const first = captureFlipRects(host, ids);
  if (first.size === 0) return null;
  const spring = springEasing();
  const stageEl = (host as ParentNode).querySelector?.(".react-flow");
  const r = stageEl?.getBoundingClientRect();
  const stage: FlipRect | undefined = r && r.width > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined;
  holdCanvasSpaceFlip(spring.ms);
  return () => void flipWhenLanded(host, first, { zoom: zoomOf(), stage, ...spring });
}
