"use client";
import { useSyncExternalStore } from "react";
import type { ChipContent } from "./motion/chip-picture";
import type { PaneColors } from "./motion/pane-bitmap";
import type { GenieRect as FlightRect } from "./canvas-genie";

/**
 * A minimize or restore that a pane DRAG ends in (CanvasSpacePaneDrag): the drag's own ghost lands in place of the
 * arc flight, and the pictures were taken before the pane was lifted (hidden now, a snapshot would show its seat).
 */
export interface PaneDropOptions {
  shot?: ImageBitmap | null;
  page?: ImageBitmap | null;
  /** Minimize: the chip seat it was dropped on (an index into the chip row). */
  at?: number;
  /** The split order the drop leaves: a restored pane where it was dropped, or the order a lifted pane was moved to first. */
  order?: string[];
  /** Land the ghost on `rect` (the chip, or the pane's new box); resolves when it is there. */
  land: (rect: FlightRect) => Promise<void>;
}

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
type Handler = (nodeId: string, drop?: PaneDropOptions) => void;
const handlers = new Set<Handler>();
const restoreHandlers = new Set<Handler>();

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
  /** Minimize `nodeId` (a header button, or a drop on the Top Bar). False when no Focus layer is mounted to answer. */
  request(nodeId: string, drop?: PaneDropOptions): boolean {
    for (const handler of handlers) handler(nodeId, drop);
    return handlers.size > 0;
  },
  onRequest(handler: Handler): () => void {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
  /** Restore `nodeId` (a mini chip on the Overview card once its Space is back in Focus, or a chip dropped in the Space). */
  requestRestore(nodeId: string, drop?: PaneDropOptions): boolean {
    for (const handler of restoreHandlers) handler(nodeId, drop);
    return restoreHandlers.size > 0;
  },
  onRestoreRequest(handler: Handler): () => void {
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
