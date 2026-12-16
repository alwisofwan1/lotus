"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { canvasSpaceFlashStore, type SpaceFlash } from "../services/canvas-space-flash-store";

/** How long the name stays: long enough to read during the camera flight, short enough to never wait on. */
export const SPACE_FLASH_MS = 1100;

/**
 * The Space's name, large and centred for a moment while the camera flies there (decision 8), so a
 * switch reads as arriving somewhere. Purely visual: aria-hidden, click-through, and the switcher's
 * pressed pill already tells assistive tech where you are. Reduced motion: no flash at all (CSS).
 */
export function CanvasSpaceFlash() {
  const [flash, setFlash] = useState<SpaceFlash | null>(null);
  useEffect(() => canvasSpaceFlashStore.subscribe(setFlash), []);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), SPACE_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  if (!flash) return null;
  return (
    <div key={flash.seq} className="canvas-space-flash" aria-hidden="true" style={{ "--space-color": flash.color } as CSSProperties}>
      <i className="canvas-space-flash-dot" />
      <span>{flash.name}</span>
    </div>
  );
}
