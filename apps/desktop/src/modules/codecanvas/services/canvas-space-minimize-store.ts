"use client";
import { useSyncExternalStore } from "react";
import type { ChipContent } from "./motion/chip-picture";
import type { PaneColors } from "./motion/pane-bitmap";

export interface ChipFace {
  content: ChipContent;
  colors: PaneColors;
  /** A real picture of the pane (native snapshot), when one was taken: drawn instead of `content`. */
  image?: ImageBitmap;
  /** The part of `image` (a fraction of its height, from the top) that is the pane header: the chip leaves it out. */
  headerFrac?: number;
}

/**
 * Who can be minimized right now, and which panes are hidden. Published by CanvasSpaceMinimizeLayer while a
 * Space is in Focus, read by every node's header action (the minimize button) and by the Browser Node (its
 * native WebView must park while its pane is hidden: opacity does not reach a native view). Requests travel
 * back through `request`, so a button deep in a node never needs a prop. Module-level, like the other
 * canvas stores: a node subscribes without the graph re-rendering.
 */
export interface SpaceMinimizeState {
  /** Panes that show the minimize button: the visible members of the Space in Focus, when 2+ are left. */
  minimizable: ReadonlySet<string>;
  /** Panes hidden in place: minimized ones, and a restoring one until its Genie lands. */
  hidden: ReadonlySet<string>;
}

const EMPTY: SpaceMinimizeState = { minimizable: new Set(), hidden: new Set() };

let state: SpaceMinimizeState = EMPTY;
const listeners = new Set<() => void>();
const handlers = new Set<(nodeId: string) => void>();
const restoreHandlers = new Set<(nodeId: string) => void>();

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

export const canvasSpaceMinimizeStore = {
  get: (): SpaceMinimizeState => state,
  set(next: SpaceMinimizeState): void {
    if (sameSet(next.minimizable, state.minimizable) && sameSet(next.hidden, state.hidden)) return;
    state = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Minimize `nodeId` (a header button). False when no Focus layer is mounted to answer. */
  request(nodeId: string): boolean {
    for (const handler of handlers) handler(nodeId);
    return handlers.size > 0;
  },
  onRequest(handler: (nodeId: string) => void): () => void {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
  /** Restore `nodeId` (a mini chip on the Overview card, once its Space is back in Focus). */
  requestRestore(nodeId: string): boolean {
    for (const handler of restoreHandlers) handler(nodeId);
    return restoreHandlers.size > 0;
  },
  onRestoreRequest(handler: (nodeId: string) => void): () => void {
    restoreHandlers.add(handler);
    return () => {
      restoreHandlers.delete(handler);
    };
  },
  reset(): void {
    if (state === EMPTY) return;
    state = EMPTY;
    for (const listener of listeners) listener();
  },
};

/**
 * The face of each minimized pane's chip, kept from the moment it was minimized (its pane is hidden after
 * that, and a hidden terminal may stop drawing). Read by the Top Bar chip and the Overview card's mini chip.
 */
export const spaceChipFaces = new Map<string, ChipFace>();

/** True when this pane shows the minimize button. */
export function useSpaceMinimizable(nodeId: string | null): boolean {
  return useSyncExternalStore(
    canvasSpaceMinimizeStore.subscribe,
    () => Boolean(nodeId && state.minimizable.has(nodeId)),
    () => false,
  );
}

/** True while this pane is hidden in place (minimized in Focus, or restoring). */
export function useSpaceMinimizedHidden(nodeId: string | null): boolean {
  return useSyncExternalStore(
    canvasSpaceMinimizeStore.subscribe,
    () => Boolean(nodeId && state.hidden.has(nodeId)),
    () => false,
  );
}
