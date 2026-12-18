import { ARRANGE_ANIM_MS } from "./canvas-arrange";
import { canvasFrameOverviewStore } from "./canvas-frame-overview-store";
import { CANVAS_MOTION, canvasMotionEnabled } from "./canvas-motion";
import { canvasSpaceFocusStore } from "./canvas-space-focus-store";
import { canvasSpaceMinimizeStore } from "./canvas-space-minimize-store";

/**
 * A mini chip on an Overview card was clicked (mockups/canvas-minimize-chips.html): go back into the Space the
 * Overview was opened from, then restore that pane from its Top Bar chip. The restore waits for the camera to
 * land in the Space: the flight measures where the pane will sit on screen, and a camera still gliding would
 * put that place somewhere else. False when nothing answered (no canvas, or not the Space it came from).
 */
export function restoreFromOverview(frameId: string, nodeId: string): boolean {
  const s = canvasFrameOverviewStore.get();
  if (!s.active || s.lastId !== frameId) return false;
  if (!canvasFrameOverviewStore.requestToggle()) return false;
  if (canvasSpaceFocusStore.get().frameId !== frameId) return false;
  const wait = canvasMotionEnabled() ? Math.max(ARRANGE_ANIM_MS, CANVAS_MOTION.reframeMs) : 0;
  // Two frames at least: the minimize layer registers its restore handler once it has left Overview mode.
  setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => canvasSpaceMinimizeStore.requestRestore(nodeId))), wait);
  return true;
}
