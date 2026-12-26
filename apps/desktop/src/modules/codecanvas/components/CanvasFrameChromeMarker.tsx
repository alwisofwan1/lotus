"use client";
import { Panel, useStore } from "@xyflow/react";
import { FRAME_CHROME_ZOOM } from "../services/canvas-frame-space";
import { frameColorOf } from "../services/canvas-frame-palette";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { CanvasSpaceSplitOverlay } from "./CanvasSpaceSplitOverlay";
import { CanvasSpaceFocusAdd } from "./CanvasSpaceFocusAdd";
import { CanvasSpaceMinimizeLayer } from "./CanvasSpaceMinimizeLayer";
import { CanvasSpacePaneDrag } from "./CanvasSpacePaneDrag";
import { CanvasSpaceIslandReveal } from "./CanvasSpaceIslandReveal";

/**
 * Hidden marker that lets CSS hide every Frame's chrome (border, tint, title tab, grips) while the
 * camera is zoomed in (decision 32). The selector returns a boolean, so React re-renders only when
 * the zoom crosses the threshold, never per zoom tick, and no Frame node re-renders at all: the CSS
 * (styles/canvas/canvas-frame-node.css) reads `data-frame-chrome` through `:has`.
 */
export function CanvasFrameChromeMarker() {
  const zoomedIn = useStore((s) => s.transform[2] >= FRAME_CHROME_ZOOM);
  return (
    <>
      <Panel position="top-left" className="canvas-frame-chrome-marker" data-frame-chrome={zoomedIn ? "off" : "on"} aria-hidden />
      <CanvasSpaceFocusMarker />
      <CanvasSpaceSplitOverlay />
      <CanvasSpaceFocusAdd />
      <CanvasSpaceMinimizeLayer />
      <CanvasSpacePaneDrag />
      <CanvasSpaceIslandReveal />
    </>
  );
}

/**
 * Space Focus marker: `data-space-focus` steps the board chrome aside and `data-space-color` tints the
 * backdrop with the focused Space's colour, both through `:has` in canvas-frame-node.css. The colour
 * selector returns a palette id, so a re-render happens only when the focus or the colour changes.
 */
function CanvasSpaceFocusMarker() {
  const frameId = useSpaceFocusFrameId();
  const colorId = useStore((s) => {
    if (!frameId) return null;
    const raw = s.nodeLookup.get(frameId)?.data?.colorId;
    return frameColorOf(typeof raw === "string" ? raw : undefined).id;
  });
  const board = useStore((s) => (frameId ? s.nodeLookup.get(frameId)?.data?.board === true : false));
  return (
    <Panel
      position="top-left"
      className="canvas-space-focus-marker"
      data-space-focus={frameId ? "on" : "off"}
      data-space-color={colorId ?? undefined}
      data-space-board={board ? "true" : undefined}
      aria-hidden
    />
  );
}
