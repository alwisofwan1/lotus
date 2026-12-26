"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useReactFlow, useStore } from "@xyflow/react";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { useSpaceFocusSlot } from "../services/canvas-space-focus-slot";
import { useSpaceSplitPaused } from "../services/canvas-space-split-store";
import { attachPaneDrag, type PaneDragLive } from "../services/space-pane-drag/pane-drag-controller";

/**
 * Space Focus pane drag (services/space-pane-drag/pane-drag-controller.ts, mockups/canvas-drag-to-topbar.html):
 * mounted with the other Focus layers (CanvasFrameChromeMarker) while a Space is in Focus and node focus is not
 * holding the layout. It renders nothing: the ghost and the seat are plain elements the controller owns.
 *
 * occlusion-exempt: the ghost is on screen only while the pointer drags it.
 */
export function CanvasSpacePaneDrag() {
  const frameId = useSpaceFocusFrameId();
  const paused = useSpaceSplitPaused();
  // A Board is not a split: its panes are dragged freely, by React Flow.
  const board = useStore((s) => (frameId ? s.nodeLookup.get(frameId)?.data?.board === true : false));
  return frameId && !paused && !board ? <PaneDrag frameId={frameId} /> : null;
}

function PaneDrag({ frameId }: { frameId: string }) {
  const host = useStore((s) => s.domNode);
  const nodes = useStore((s) => s.nodes);
  const { flowToScreenPosition, getZoom } = useReactFlow();
  const slot = useSpaceFocusSlot();
  const live = useRef<PaneDragLive>({ nodes, flowToScreen: flowToScreenPosition, zoom: getZoom, slot });
  useLayoutEffect(() => {
    live.current = { nodes, flowToScreen: flowToScreenPosition, zoom: getZoom, slot };
  });

  useEffect(() => (host ? attachPaneDrag({ host, frameId, live: () => live.current }) : undefined), [host, frameId]);
  return null;
}
