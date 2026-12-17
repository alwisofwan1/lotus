"use client";
import { useEffect, useLayoutEffect } from "react";
import type { MutableRefObject } from "react";
import { frameSplitOf, type FrameSplit } from "../services/canvas-frame-split";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import { carryMinimized } from "../services/canvas-space-minimize";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { canvasSpaceSplitStore } from "../services/canvas-space-split-store";
import { canvasMotionEnabled } from "../services/canvas-motion";
import { frameIdOf } from "../services/canvas-frames";
import { springEasing } from "../services/motion/canvas-spring";
import { captureFlipRects, flipWhenLanded, holdFlipPanes } from "../services/motion/space-flip";

interface Deps {
  /** For the zoom the FLIP divides by (1 when absent). */
  flowInstance?: ReactFlowInstance | null;
  nodesRef: MutableRefObject<Node[]>;
  focusedNodeIdRef: MutableRefObject<string | null>;
  retileFrameMembers: (frameId: string, split?: FrameSplit) => unknown;
}

/**
 * Answers the Space Focus split handles (CanvasSpaceSplitOverlay): a swap or a divider drag arrives as a whole
 * new split for the focused Space, is stored on its Frame and re-tiled inside the Frame's box in ONE update.
 * That write is a user edit, so it is one undo step (like a Frame Grid swap); the Frame tiling that runs when
 * Focus is entered stays automatic and never is.
 *
 * Only the Space in Focus takes a split, and not while node focus owns the layout (it pauses the handles).
 *
 * Motion: a FLIP on a spring (services/motion/space-flip.ts, mockups/space-flip-stage.html). The panes' rects are
 * read, the new split lands in one commit with the wrapper transition held off, and each pane plays from its old
 * rect to the new one on the compositor, size included.
 */
export function useCanvasSpaceSplit({ depsRef }: { depsRef: MutableRefObject<Deps> }) {
  // Node focus draws a hero and a rail, not the split: the handles step aside while it lasts.
  useLayoutEffect(() => {
    canvasSpaceSplitStore.setPaused(Boolean(depsRef.current.focusedNodeIdRef.current));
  });

  useEffect(() => canvasSpaceSplitStore.onApply((frameId, split) => {
    const d = depsRef.current;
    if (d.focusedNodeIdRef.current || canvasSpaceFocusStore.get().frameId !== frameId) return;
    const motion = canvasMotionEnabled() && typeof document !== "undefined";
    const spring = springEasing();
    const members = d.nodesRef.current.filter((n) => frameIdOf(n) === frameId).map((n) => n.id);
    const first = motion ? captureFlipRects(document, members) : null;
    if (motion) holdFlipPanes(document, members, spring.ms);
    // A swap or a resize only knows the visible panes: the minimized ones keep their place.
    const frame = d.nodesRef.current.find((n) => n.id === frameId);
    d.retileFrameMembers(frameId, carryMinimized(frameSplitOf(frame), split));
    if (!first) return;
    return flipWhenLanded(document, first, { zoom: d.flowInstance?.getZoom() ?? 1, ...spring });
  }), [depsRef]);
}
