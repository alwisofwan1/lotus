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
/** A handler may hand back when its re-tile is on screen (the frame its FLIP starts in). */
type ApplyHandler = (frameId: string, split: FrameSplit) => Promise<unknown> | void;
const applyHandlers = new Set<ApplyHandler>();
let landing: Promise<void> = Promise.resolve();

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
    const pending: Promise<unknown>[] = [];
    for (const handler of applyHandlers) {
      const landed = handler(frameId, split);
      if (landed) pending.push(landed);
    }
    landing = Promise.all(pending).then(() => undefined);
    return applyHandlers.size > 0;
  },
  /**
   * Resolves in the frame the last `apply` lands in (before it is painted), so a motion that belongs with
   * the re-tile (the Genie of a minimize) starts in the same frame as the panes, not a frame or two later.
   */
  landed(): Promise<void> {
    return landing;
  },
  onApply(handler: ApplyHandler): () => void {
    applyHandlers.add(handler);
    return () => {
      applyHandlers.delete(handler);
    };
  },
  /** Test seam. */
  reset(): void {
    paused = false;
    landing = Promise.resolve();
  },
};

export function useSpaceSplitPaused(): boolean {
  return useSyncExternalStore(canvasSpaceSplitStore.subscribe, () => paused, () => false);
}
