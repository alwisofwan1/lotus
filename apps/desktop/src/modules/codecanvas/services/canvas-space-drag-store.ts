"use client";
import { useSyncExternalStore } from "react";

/**
 * Space Focus pane drag (CanvasSpacePaneDrag, mockups/canvas-drag-to-topbar.html): what the drag shows outside
 * its own ghost. The minimize layer reads it to hide the lifted pane in place (so a Browser Node parks its native
 * view, like a minimized one) and to open a seat in the chip row. A dragged chip's own place is marked on the chip
 * by the drag (data attributes), and a drop on another Space's pill travels through `requestMove`.
 * Module-level, like the other canvas stores.
 */
export interface SpaceDragState {
  /** The pane being dragged out of the split: hidden in place, its seat drawn by the drag. */
  lifted: string | null;
  /** A pane over the Top Bar: the chip row opens an empty seat at this index. */
  slotAt: number | null;
}

const EMPTY: SpaceDragState = { lifted: null, slotAt: null };
let state: SpaceDragState = EMPTY;
const listeners = new Set<() => void>();
const moveHandlers = new Set<(nodeId: string, frameId: string) => void>();

export const canvasSpaceDragStore = {
  get: (): SpaceDragState => state,
  set(patch: Partial<SpaceDragState>): void {
    const next = { ...state, ...patch };
    if (next.lifted === state.lifted && next.slotAt === state.slotAt) return;
    state = next;
    for (const listener of listeners) listener();
  },
  reset(): void {
    canvasSpaceDragStore.set(EMPTY);
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Move `nodeId` into the Space `frameId` (a pane dropped on its pill). False when no canvas answers. */
  requestMove(nodeId: string, frameId: string): boolean {
    for (const handler of moveHandlers) handler(nodeId, frameId);
    return moveHandlers.size > 0;
  },
  onMoveRequest(handler: (nodeId: string, frameId: string) => void): () => void {
    moveHandlers.add(handler);
    return () => {
      moveHandlers.delete(handler);
    };
  },
};

export function useSpaceDragState(): SpaceDragState {
  return useSyncExternalStore(canvasSpaceDragStore.subscribe, () => state, () => EMPTY);
}
