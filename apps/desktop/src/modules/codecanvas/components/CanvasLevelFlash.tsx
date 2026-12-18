"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canvasFrameOverviewStore } from "../services/canvas-frame-overview-store";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";

/** Where the user is: the Overview, a Space (by id), or the plain board (neither). */
export interface CanvasLevel {
  overview: boolean;
  spaceId: string | null;
}

const FLASH_MS = 700;

/**
 * What the flash says after a move, or null for no flash. Opening the Overview says "Overview · ⌃0";
 * landing in a Space from another level says "<name> · ⌃0" (the chord that goes back); switching
 * between Spaces says only the name. Leaving to the plain board says nothing.
 */
export function levelFlashText(prev: CanvasLevel, next: CanvasLevel, nameOf: (id: string) => string | undefined, chord?: string): string | null {
  const tail = chord ? ` · ${chord}` : "";
  if (next.overview && !prev.overview) return `Overview${tail}`;
  if (!next.spaceId || next.spaceId === prev.spaceId) return null;
  const name = nameOf(next.spaceId) ?? "Space";
  return prev.spaceId ? name : `${name}${tail}`;
}

const overviewActive = () => canvasFrameOverviewStore.get().active;

/**
 * Level flash (mockup canvas-space-overview-merge): a short pill under the Top Bar naming the level
 * just reached, so a keyboard toggle (⌃0, ⌘↵, Esc) always says where it went. Live region, polite.
 */
export function CanvasLevelFlash({ names, chord }: { names: ReadonlyMap<string, string>; chord?: string }) {
  const overview = useSyncExternalStore(canvasFrameOverviewStore.subscribe, overviewActive, () => false);
  const spaceId = useSpaceFocusFrameId();
  const prevRef = useRef<CanvasLevel>({ overview, spaceId });
  const namesRef = useRef(names);
  namesRef.current = names;
  const [flash, setFlash] = useState<{ text: string; on: boolean }>({ text: "", on: false });

  useEffect(() => {
    const prev = prevRef.current;
    const next = { overview, spaceId };
    prevRef.current = next;
    const text = levelFlashText(prev, next, (id) => namesRef.current.get(id), chord);
    if (!text) return;
    setFlash({ text, on: true });
    const timer = window.setTimeout(() => setFlash((f) => ({ ...f, on: false })), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [overview, spaceId, chord]);

  return (
    <div className="canvas-level-flash" data-on={flash.on ? "true" : undefined} data-testid="canvas-level-flash" role="status" aria-live="polite">
      {flash.text}
    </div>
  );
}
