import type { CanvasViewportFrame } from "./canvas-viewport-motion";

/** Below half a screen pixel of pan and a 0.1% zoom step, two cameras look the same. */
const PAN_EPSILON_PX = 0.5;
const ZOOM_EPSILON = 0.001;

/**
 * True when gliding from `a` to `b` would move nothing visible. A glide that goes nowhere still costs a
 * motion state, a LOD freeze and a burst of frames, so callers skip it.
 */
export function viewportsMatch(a: CanvasViewportFrame, b: CanvasViewportFrame): boolean {
  return (
    Math.abs(a.x - b.x) < PAN_EPSILON_PX &&
    Math.abs(a.y - b.y) < PAN_EPSILON_PX &&
    Math.abs(a.zoom - b.zoom) < ZOOM_EPSILON * Math.max(1, Math.abs(b.zoom))
  );
}
