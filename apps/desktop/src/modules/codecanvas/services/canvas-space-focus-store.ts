"use client";
import { useSyncExternalStore } from "react";

/**
 * Space Focus: one Space fills the window and the board chrome (tool rail, corner controls) steps
 * aside, so the Space reads as one clean split; the prompt island stays for canvas commands. The camera move itself is the
 * existing Frame focus (`focusFrame`: members tiled to fill the visible area); this store only says
 * WHICH Space is in focus and where the camera stood before, so leaving returns the board as it was.
 *
 * Module-level store (same pattern as canvasFrameOverviewStore): the marker and the Frame nodes
 * subscribe without re-rendering the graph. Requests travel through `request`, so a button deep in
 * a node (FrameSelectionPill) asks for focus without prop drilling; `useCanvasSpaceFocus` answers.
 */
export interface SpaceFocusViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface SpaceFocusState {
  /** The canvas (project) the focus belongs to; a different canvas never inherits it. */
  canvasKey: string | null;
  frameId: string | null;
  /** The board camera before the first entry; switching Spaces while focused keeps it. */
  returnViewport: SpaceFocusViewport | null;
}

const EMPTY: SpaceFocusState = { canvasKey: null, frameId: null, returnViewport: null };

let state: SpaceFocusState = EMPTY;
const listeners = new Set<() => void>();
const requestHandlers = new Set<(frameId: string) => void>();
const exitHandlers = new Set<() => void>();

function commit(next: SpaceFocusState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const canvasSpaceFocusStore = {
  get: (): SpaceFocusState => state,
  isActive: (): boolean => state.frameId !== null,
  enter(canvasKey: string, frameId: string, returnViewport: SpaceFocusViewport | null): void {
    if (state.canvasKey === canvasKey && state.frameId === frameId && state.returnViewport === returnViewport) return;
    commit({ canvasKey, frameId, returnViewport });
  },
  /** Follow a Space switch while focused; a no-op when not focused. */
  follow(frameId: string): void {
    if (state.frameId === null || state.frameId === frameId) return;
    commit({ ...state, frameId });
  },
  clear(): void {
    if (state.frameId === null && state.canvasKey === null) return;
    commit(EMPTY);
  },
  /** Ask the canvas to focus a Space. False when no canvas is mounted to answer. */
  request(frameId: string): boolean {
    for (const handler of requestHandlers) handler(frameId);
    return requestHandlers.size > 0;
  },
  onRequest(handler: (frameId: string) => void): () => void {
    requestHandlers.add(handler);
    return () => {
      requestHandlers.delete(handler);
    };
  },
  /**
   * Ask the canvas to leave Focus the one way it leaves (Esc, the Top Bar "Board" button, a hotkey):
   * clear the state and glide back to the board camera. False when no canvas is mounted to answer.
   */
  exit(): boolean {
    if (state.frameId === null) return false;
    for (const handler of exitHandlers) handler();
    if (exitHandlers.size === 0) commit(EMPTY);
    return exitHandlers.size > 0;
  },
  onExit(handler: () => void): () => void {
    exitHandlers.add(handler);
    return () => {
      exitHandlers.delete(handler);
    };
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Test seam: back to "not focused" without dropping subscribers. */
  reset(): void {
    state = EMPTY;
  },
};

/** The focused Space id, or null. Re-renders only when that id changes. */
export function useSpaceFocusFrameId(): string | null {
  return useSyncExternalStore(canvasSpaceFocusStore.subscribe, () => state.frameId, () => null);
}

/**
 * Dock → Agents (mockup canvas-smart-split-full.html): an agent that lives in a Space is reached by
 * focusing that Space, not by flying the camera to the node alone. False when the node is in no
 * Space (or the Space is gone, or no canvas answers): the caller falls back to its own camera move.
 */
export function requestSpaceFocusForNode(
  nodes: readonly { id: string; type?: string; data?: unknown }[],
  nodeId: string,
): boolean {
  const data = nodes.find((n) => n.id === nodeId)?.data as { frameId?: unknown } | undefined;
  const frameId = typeof data?.frameId === "string" ? data.frameId : "";
  if (!frameId || !nodes.some((n) => n.id === frameId && n.type === "frame")) return false;
  return canvasSpaceFocusStore.request(frameId);
}
