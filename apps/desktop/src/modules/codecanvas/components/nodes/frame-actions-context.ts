"use client";
import { createContext, useContext } from "react";

/**
 * What a Frame's title tab can do. FrameNode is rendered by React Flow from a static node-type
 * map, so the canvas hands these in through context instead of props. The defaults are no-ops so
 * a Frame rendered outside the canvas (a test, a preview) is inert rather than throwing.
 */
export type SpaceSpawnKind = "terminal" | "agent" | "note" | "browser" | "context" | "board";

export interface FrameActions {
  rename: (frameId: string, title: string) => void;
  recolor: (frameId: string, colorId: string) => void;
  fit: (frameId: string) => void;
  /** Delete the Frame, members stay loose. Undoable. */
  deleteKeepMembers: (frameId: string) => void;
  /** Open the confirm dialog for "Delete with contents". */
  requestDeleteWithContents: (frameId: string) => void;
  /** Why a Board cannot be added from this Space (the Space limit), or null. */
  boardBlock?: (frameId: string) => string | null;
  /** On a Board: what the Add panel says about everything that is not a drawing. Null on a plain Space. */
  addRule?: (frameId: string) => { text: string; blocked: boolean } | null;
  /**
   * Add a pane to the Space (its "+" and the Top Bar "Add" in Focus): it joins the Space and the split re-tiles.
   * "board" is the exception: it opens a new Space to draw in, or turns this one into it when it is empty.
   * `url` opens a browser on that page instead of a blank one.
   */
  spawn: (frameId: string, kind: SpaceSpawnKind, options?: { url?: string }) => void;
}

const noop = () => {};

export const FrameActionsContext = createContext<FrameActions>({
  rename: noop,
  recolor: noop,
  fit: noop,
  deleteKeepMembers: noop,
  requestDeleteWithContents: noop,
  spawn: noop,
});

export const useFrameActions = (): FrameActions => useContext(FrameActionsContext);
