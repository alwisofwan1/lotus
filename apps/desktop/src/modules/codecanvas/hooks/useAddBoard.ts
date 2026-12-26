"use client";
import { useCallback, useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import type { Node } from "@xyflow/react";
import { canBecomeBoard } from "../services/canvas-board-space";
import { frameBoxOf } from "../services/canvas-frame-space";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";

/** How long a new Board is followed: the Frame Grid moves it into its slot right after it is created. */
const FOLLOW_MS = 600;

interface Deps {
  nodes: Node[];
  nodesLatestRef: MutableRefObject<Node[]>;
  /** A new Board (`into` absent), or `into` turned into one. Null when refused (a notice says why). */
  addBoardFrame: (centre: { x: number; y: number }, into?: string) => string | null;
  spawnCentreRef: { readonly current: (() => { x: number; y: number } | null) | null };
}

/**
 * Open a Space that was only just created. The Frame exists after the next render and the Frame Grid then moves and
 * resizes it, so the focus is asked for again each time its box changes, briefly.
 */
export function useFollowNewSpace(nodes: Node[]): (id: string) => void {
  const pending = useRef<{ id: string; box: string; until: number } | null>(null);

  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    const left = canvasSpaceFocusStore.get().frameId !== p.id;
    if (performance.now() > p.until || (p.box && left)) {
      pending.current = null; // settled, or the user already went elsewhere
      return;
    }
    const frame = nodes.find((n) => n.id === p.id);
    if (!frame) return;
    const box = JSON.stringify([frameBoxOf(frame), frame.data.board === true]);
    if (box === p.box) return;
    p.box = box;
    canvasSpaceFocusStore.request(p.id);
  }, [nodes]);

  return useCallback((id) => { pending.current = { id, box: "", until: performance.now() + FOLLOW_MS }; }, []);
}

/**
 * "Add → Board": make the Board, then open it in Focus.
 */
export function useAddBoard({ nodes, nodesLatestRef, addBoardFrame, spawnCentreRef }: Deps): (fromFrameId: string) => void {
  const follow = useFollowNewSpace(nodes);
  return useCallback((fromFrameId) => {
    const into = canBecomeBoard(nodesLatestRef.current, fromFrameId) ? fromFrameId : undefined;
    const id = addBoardFrame(spawnCentreRef.current?.() ?? { x: 0, y: 0 }, into);
    if (id) follow(id);
  }, [nodesLatestRef, addBoardFrame, spawnCentreRef, follow]);
}
