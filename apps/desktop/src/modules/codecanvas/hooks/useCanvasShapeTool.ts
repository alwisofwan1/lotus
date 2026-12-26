"use client";
import { useCallback, useEffect, useState } from "react";
import type { Node } from "@xyflow/react";
import type { CanvasShapeKind, CanvasShapeStyle } from "../types/canvas";
import { focusedBoard } from "../services/canvas-board-space";
import { markEscapeHandled } from "../services/canvas-escape-layer";
import { frameMembers } from "../services/canvas-frames";
import { isEditableCanvasKeyTarget } from "../services/canvas-keyboard-guard";
import { textToolEditTarget } from "../services/canvas-shape";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { liveThemedShapeStyle } from "../services/canvas-theme-fill";
import type { CanvasTool } from "../services/canvas-tool";

interface Deps {
  nodes: Node[];
  /** Settings → Canvas "tool rail". A Board shows the rail even when this is off. */
  railSetting: boolean;
  addShapeNode: (shape: CanvasShapeKind, at?: { x: number; y: number }, size?: { w: number; h: number }, points?: Array<[number, number]>, style?: CanvasShapeStyle) => string;
  setSelectedNodes: (ids: Set<string>) => void;
  patchNodeData: (id: string, patch: Record<string, unknown>) => void;
}

/** A pen mark no longer than this (canvas px) is a click, not a stroke. */
const CLICK_MARK_PX = 6;

/**
 * The active whiteboard tool (UI-only) and what a finished shape gesture does. Picking a shape tool then
 * drawing makes that shape and goes back to select, except the pen on a Board, which stays for the next stroke.
 * Entering an empty Board picks the pen; leaving a Board puts the tool down, since the next Space may have no rail.
 */
export function useCanvasShapeTool({ nodes, railSetting, addShapeNode, setSelectedNodes, patchNodeData }: Deps) {
  const [activeTool, setActiveTool] = useState<CanvasTool>("select");
  const board = focusedBoard(nodes, useSpaceFocusFrameId());
  const boardId = board?.id ?? null;

  // Adjusted during render, so the rail never paints one frame with the wrong tool.
  const [seenBoardId, setSeenBoardId] = useState<string | null>(null);
  if (boardId !== seenBoardId) {
    setSeenBoardId(boardId);
    setActiveTool(boardId && frameMembers(nodes, boardId).length === 0 ? "draw" : "select");
  }

  // The Board can still be selected from the Overview; left so, ⇧⌘G or F2 would act on it from inside.
  const boardSelected = board?.selected === true;
  useEffect(() => {
    if (boardSelected) setSelectedNodes(new Set(nodes.filter((n) => n.selected && n.id !== boardId).map((n) => n.id)));
  }, [boardSelected, boardId, nodes, setSelectedNodes]);

  // On a Board, Escape first puts the tool down; only the next one leaves the Space. Capture phase, so the
  // Space Focus listener sees the mark whatever order the two subscribed in.
  useEffect(() => {
    if (!boardId || activeTool === "select") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isEditableCanvasKeyTarget(event.target)) return;
      markEscapeHandled(event);
      setActiveTool("select");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [boardId, activeTool]);

  const handleCreateShape = useCallback(
    (shape: CanvasShapeKind, position: { x: number; y: number }, size: { w: number; h: number }, points?: Array<[number, number]>) => {
      // Text tool over an existing editable shape edits THAT shape's text (Excalidraw) instead of
      // stacking a loose text node that any later z change would hide under the shape.
      const targetId = shape === "text" ? textToolEditTarget(position, nodes) : null;
      if (targetId) {
        setSelectedNodes(new Set([targetId]));
        patchNodeData(targetId, { editRequestId: Date.now() });
        setActiveTool("select");
        return;
      }
      // An empty Board opens with the pen in hand, so the first click is often just a click: it leaves no dot.
      // Once something is drawn a click does make one (the dot on an "i").
      if (shape === "draw" && boardId && Math.max(size.w, size.h) < CLICK_MARK_PX && frameMembers(nodes, boardId).length === 0) return;
      // Premium theme-aware default: containers are born with a translucent tint of the live
      // theme accent (stamped, persisted) instead of fully transparent.
      addShapeNode(shape, position, size, points, liveThemedShapeStyle(shape) ?? undefined);
      if (!(boardId && shape === "draw")) setActiveTool("select");
    },
    [addShapeNode, nodes, setSelectedNodes, patchNodeData, boardId],
  );

  return { boardId, activeTool, setActiveTool, handleCreateShape, showToolRail: railSetting || boardId !== null };
}
