"use client";
import { useSyncExternalStore } from "react";

/**
 * Which panes may be maximized right now, and which one is. Published by useCanvasSpaceMaximize from the
 * node focus state + the Space Focus store, read by every node's focus action (CanvasNodeFocusAction) so
 * the Maximize / Restore control shows only on members of the Space in Focus. Module-level, like
 * canvasSpaceFocusStore: a node subscribes without the graph re-rendering.
 */
export interface SpaceMaximizeState {
  /** The Space in Focus, or null. */
  spaceFrameId: string | null;
  /** Its window members: the panes that get the Maximize control. */
  members: ReadonlySet<string>;
  /** The maximized pane (the node focus hero, when it is a member), or null. */
  maximizedId: string | null;
}

const EMPTY: SpaceMaximizeState = { spaceFrameId: null, members: new Set(), maximizedId: null };

let state: SpaceMaximizeState = EMPTY;
const listeners = new Set<() => void>();

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

export const canvasSpaceMaximizeStore = {
  get: (): SpaceMaximizeState => state,
  set(next: SpaceMaximizeState): void {
    if (next.spaceFrameId === state.spaceFrameId && next.maximizedId === state.maximizedId && sameSet(next.members, state.members)) return;
    state = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Test seam. */
  reset(): void {
    state = EMPTY;
  },
};

export type SpaceMaximizeRole = "none" | "maximize" | "restore";

export function spaceMaximizeRole(s: SpaceMaximizeState, nodeId: string | null): SpaceMaximizeRole {
  if (!nodeId || !s.members.has(nodeId)) return "none";
  return s.maximizedId === nodeId ? "restore" : "maximize";
}

/** This node's control: none (not in the Space in Focus), maximize, or restore (it is the maximized one). */
export function useSpaceMaximizeRole(nodeId: string | null): SpaceMaximizeRole {
  return useSyncExternalStore(
    canvasSpaceMaximizeStore.subscribe,
    () => spaceMaximizeRole(state, nodeId),
    () => "none",
  );
}
