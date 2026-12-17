"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { Node } from "@xyflow/react";
import { isTiledCanvasNode } from "../services/canvas-arrange";
import { frameMembers } from "../services/canvas-frames";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { canvasSpaceMaximizeStore, type SpaceMaximizeState } from "../services/canvas-space-maximize-store";

interface Deps {
  canvasKey: string;
  nodes: Node[];
  /** The node focus hero (useCanvasFocusMode). Inside the Space in Focus it is the maximized pane. */
  focusedNodeIdRef: RefObject<string | null>;
  exitFocus: (opts: { restore: boolean; camera?: boolean }) => void;
}

function readState(canvasKey: string, nodes: readonly Node[], heroId: string | null): SpaceMaximizeState {
  const focus = canvasSpaceFocusStore.get();
  const spaceFrameId = focus.frameId && focus.canvasKey === canvasKey ? focus.frameId : null;
  const members = new Set(spaceFrameId ? frameMembers(nodes, spaceFrameId).filter(isTiledCanvasNode).map((n) => n.id) : []);
  return { spaceFrameId, members, maximizedId: heroId && members.has(heroId) ? heroId : null };
}

/**
 * The maximize layer of Space Focus. Maximizing itself is node focus (see canvas-space-maximize.ts); this
 * hook publishes who can be / is maximized for the node controls, and un-maximizes when the ground moves:
 *
 * - Space Focus ends (Esc on the board layer, the Overview, a deleted Space) or moves to another Space:
 *   the positions come back, the camera is left to whoever is moving it.
 * - A pane opens or closes in the maximized Space: back to the split, so the new pane is seen and a closed
 *   hero does not hand the focus to a node in some other Space.
 *
 * Mounted by useCanvasFrameFocus so CanvasPage does not grow.
 */
export function useCanvasSpaceMaximize(deps: Deps): void {
  const depsRef = useRef(deps);
  useLayoutEffect(() => {
    depsRef.current = deps;
  });

  const unmaximize = () => {
    const s = canvasSpaceMaximizeStore.get();
    if (!s.maximizedId) return;
    canvasSpaceMaximizeStore.set({ ...s, maximizedId: null });
    depsRef.current.exitFocus({ restore: true, camera: false });
  };

  // After every render: the hero, the nodes and the Space may all have moved.
  useLayoutEffect(() => {
    const prev = canvasSpaceMaximizeStore.get();
    const next = readState(deps.canvasKey, deps.nodes, deps.focusedNodeIdRef.current);
    const sameSpace = prev.spaceFrameId === next.spaceFrameId;
    const membersChanged = prev.members.size !== next.members.size || [...prev.members].some((id) => !next.members.has(id));
    if (prev.maximizedId && sameSpace && membersChanged) {
      unmaximize();
      next.maximizedId = null;
    }
    canvasSpaceMaximizeStore.set(next);
  });

  // Space Focus ended or switched to another Space.
  useEffect(
    () =>
      canvasSpaceFocusStore.subscribe(() => {
        const d = depsRef.current;
        const focus = canvasSpaceFocusStore.get();
        const frameId = focus.canvasKey === d.canvasKey ? focus.frameId : null;
        if (frameId !== canvasSpaceMaximizeStore.get().spaceFrameId) unmaximize();
        canvasSpaceMaximizeStore.set(readState(d.canvasKey, d.nodes, canvasSpaceMaximizeStore.get().maximizedId));
      }),
    [],
  );

  useEffect(() => () => canvasSpaceMaximizeStore.reset(), []);
}
