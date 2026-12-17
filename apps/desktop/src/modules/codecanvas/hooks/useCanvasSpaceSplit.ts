"use client";
import { useEffect, useLayoutEffect } from "react";
import type { MutableRefObject } from "react";
import { frameSplitOf, type FrameSplit } from "../services/canvas-frame-split";
import type { Node } from "@xyflow/react";
import { carryMinimized } from "../services/canvas-space-minimize";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { canvasSpaceSplitStore } from "../services/canvas-space-split-store";
import { holdCanvasArrangeGlide } from "../services/canvas-motion";

interface Deps {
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
 */
export function useCanvasSpaceSplit({ depsRef, glideMs }: { depsRef: MutableRefObject<Deps>; glideMs: () => number }) {
  // Node focus draws a hero and a rail, not the split: the handles step aside while it lasts.
  useLayoutEffect(() => {
    canvasSpaceSplitStore.setPaused(Boolean(depsRef.current.focusedNodeIdRef.current));
  });

  useEffect(() => canvasSpaceSplitStore.onApply((frameId, split) => {
    const d = depsRef.current;
    if (d.focusedNodeIdRef.current || canvasSpaceFocusStore.get().frameId !== frameId) return;
    holdCanvasArrangeGlide(glideMs());
    // A swap or a resize only knows the visible panes: the minimized ones keep their place.
    const frame = d.nodesRef.current.find((n) => n.id === frameId);
    d.retileFrameMembers(frameId, carryMinimized(frameSplitOf(frame), split));
  }), [depsRef, glideMs]);
}
