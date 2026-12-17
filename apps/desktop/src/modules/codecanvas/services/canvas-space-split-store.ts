"use client";
import { useSyncExternalStore } from "react";
import type { FrameSplit } from "./canvas-frame-split";

/**
 * Channel between the Space Focus split handles (grips, dividers; drawn inside React Flow) and the canvas
 * that owns the board write (useCanvasFrameFocus → retileFrameMembers). Same module-store pattern as
 * canvasSpaceFocusStore: the handles ask, the canvas answers, nothing is prop-drilled through CanvasPage.
 *
 * `paused` is true while something else owns the layout (node focus draws a hero and a rail, not the split),
 * so the handles step aside instead of offering dividers that do not match what is on screen.
 */
let paused = false;
const listeners = new Set<() => void>();
const applyHandlers = new Set<(frameId: string, split: FrameSplit) => void>();

export const canvasSpaceSplitStore = {
  isPaused: (): boolean => paused,
  setPaused(next: boolean): void {
    if (paused === next) return;
    paused = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Store `split` on the Space and re-tile it. False when no canvas is mounted to answer. */
  apply(frameId: string, split: FrameSplit): boolean {
    for (const handler of applyHandlers) handler(frameId, split);
    return applyHandlers.size > 0;
  },
  onApply(handler: (frameId: string, split: FrameSplit) => void): () => void {
    applyHandlers.add(handler);
    return () => {
      applyHandlers.delete(handler);
    };
  },
  /** Test seam. */
  reset(): void {
    paused = false;
  },
};

export function useSpaceSplitPaused(): boolean {
  return useSyncExternalStore(canvasSpaceSplitStore.subscribe, () => paused, () => false);
}
