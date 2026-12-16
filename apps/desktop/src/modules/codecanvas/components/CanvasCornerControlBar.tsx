"use client";
import { memo, useRef } from "react";
import { CanvasZoomControlView } from "./CanvasZoomControl";
import type { CanvasViewportZoomBounds } from "../services/canvas-viewport-store";
import { useCornerControlsWake } from "../hooks/useCornerControlsWake";

export interface CanvasCornerControlBarProps {
  zoom: number;
  bounds: CanvasViewportZoomBounds;
  onFitAll: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

/**
 * The bottom-right zoom instrument, and nothing else: Memory and Sessions live in the project menu
 * (Top Bar), so the corner stays quiet. Quiet-at-rest opacity is CSS-driven on the bar.
 */
export const CanvasCornerControlBar = memo(function CanvasCornerControlBar({ zoom, bounds, onFitAll, onZoomIn, onZoomOut }: CanvasCornerControlBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  // Hidden at rest; the corner or a zoom change wakes it (S1b). Hold states are CSS.
  const awake = useCornerControlsWake(barRef, zoom);

  return (
    <div ref={barRef} className="canvas-corner-bar" role="group" aria-label="Canvas controls" data-awake={awake ? "true" : undefined}>
      <CanvasZoomControlView zoom={zoom} bounds={bounds} onFitAll={onFitAll} onZoomIn={onZoomIn} onZoomOut={onZoomOut} />
    </div>
  );
});
