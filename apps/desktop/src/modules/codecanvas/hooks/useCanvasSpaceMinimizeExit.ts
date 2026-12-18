"use client";
import { useEffect } from "react";
import type { MutableRefObject } from "react";
import type { Node } from "@xyflow/react";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { canvasFrameOverviewStore } from "../services/canvas-frame-overview-store";
import { minimizedIn } from "../services/canvas-space-minimize";
import { holdCanvasArrangeGlide } from "../services/canvas-motion";

interface Deps {
  nodesRef: MutableRefObject<Node[]>;
  retileFrameMembers: (frameId: string) => unknown;
}

/**
 * Minimize applies only inside Space Focus. When a Space with minimized panes leaves Focus (Esc, Back to
 * board, ⌘↵, a switch to another Space, the Overview), its panes come back on the board: the Space is
 * re-tiled in its box with every pane, an automatic layout (no undo step). The list stays on the Frame,
 * so entering Focus again hides the same panes. Mounted by useCanvasFrameFocus so CanvasPage does not grow.
 *
 * The re-tile waits one frame, so a maximize that is unwound by the same exit lands first.
 *
 * Except into the Overview opened from that Space (mockups/canvas-minimize-chips.html): there the minimized
 * panes stay hidden (CanvasSpaceMinimizeLayer stays mounted for it) and the card lists them. The re-tile is
 * put off until the Overview closes, and skipped when it closes back into the same Space.
 */
export function useCanvasSpaceMinimizeExit({ depsRef, glideMs }: { depsRef: MutableRefObject<Deps>; glideMs: () => number }): void {
  useEffect(() => {
    let prev = canvasSpaceFocusStore.get().frameId;
    // The Space left for the Overview, waiting for the Overview to close.
    let held: string | null = null;
    const retile = (left: string) =>
      requestAnimationFrame(() => {
        const d = depsRef.current;
        if (canvasSpaceFocusStore.get().frameId === left || minimizedIn(d.nodesRef.current, left).length === 0) return;
        const overview = canvasFrameOverviewStore.get();
        if (overview.active && overview.lastId === left) {
          held = left;
          return;
        }
        holdCanvasArrangeGlide(glideMs());
        d.retileFrameMembers(left);
      });
    const offFocus = canvasSpaceFocusStore.subscribe(() => {
      const left = prev;
      prev = canvasSpaceFocusStore.get().frameId;
      if (!left || left === prev) return;
      retile(left);
    });
    const offOverview = canvasFrameOverviewStore.subscribe(() => {
      if (!held || canvasFrameOverviewStore.get().active) return;
      const left = held;
      held = null;
      retile(left);
    });
    return () => {
      offFocus();
      offOverview();
    };
  }, [depsRef, glideMs]);
}
