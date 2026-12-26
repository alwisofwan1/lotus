"use client";
import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useReactFlow, type Node, type NodeChange } from "@xyflow/react";
import type { Rect } from "../services/board-agent/board-shapes";
import { markEscapeHandled } from "../services/canvas-escape-layer";
import { anchorOf, scaleFor, scaleShapes, type Corner } from "../services/canvas-shape-scale";

export interface GroupResizeDeps {
  nodes: readonly Node[];
  onNodesChange: (changes: NodeChange<Node>[]) => void;
  patchNodeData: (id: string, patch: Record<string, unknown>) => void;
}

/** Drag a corner of a group's box: every shape in it grows or shrinks along. Escape puts it back. */
export function useGroupResize({ nodes, onNodesChange, patchNodeData }: GroupResizeDeps) {
  const flow = useReactFlow();
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return useCallback((event: ReactPointerEvent, corner: Corner, box: Rect, members: readonly string[]) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    stop.current?.();
    const ids = new Set(members);
    // Always from the shapes as they were at the start: small steps would add up rounding.
    const start = nodes.filter((n) => ids.has(n.id));
    const still = anchorOf(box, corner);
    const from = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
    const { pointerId } = event;
    let scale = 1;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const { changes, styles } = scaleShapes(start, still, scale);
      onNodesChange(changes);
      styles.forEach((style, id) => patchNodeData(id, { style }));
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const to = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
      scale = scaleFor(start, box, corner, { x: to.x - from.x, y: to.y - from.y });
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const end = () => {
      if (frame) { cancelAnimationFrame(frame); apply(); }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
      stop.current = null;
    };
    const onUp = (e: PointerEvent) => { if (e.pointerId === pointerId) end(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      markEscapeHandled(e);
      e.stopImmediatePropagation();
      scale = 1;
      frame ||= requestAnimationFrame(apply);
      end();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
    stop.current = end;
  }, [flow, nodes, onNodesChange, patchNodeData]);
}
