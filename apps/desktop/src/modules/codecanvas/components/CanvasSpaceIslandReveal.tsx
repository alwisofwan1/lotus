"use client";
import { useEffect } from "react";

/** How close to the window's bottom edge the pointer must come to call the island (px). */
export const ISLAND_EDGE_PX = 14;
/** Room around the island the pointer may cross without sending it away (px). */
const ISLAND_KEEP_PX = 28;
/** Grace before a revealed island leaves once the pointer is gone (ms). */
const ISLAND_LEAVE_MS = 450;

/** Is the pointer near enough to keep a revealed island? Pure, for the tests. */
export function keepsIsland(p: { x: number; y: number }, bar: { left: number; top: number; right: number; bottom: number }): boolean {
  return p.x >= bar.left - ISLAND_KEEP_PX && p.x <= bar.right + ISLAND_KEEP_PX && p.y >= bar.top - ISLAND_KEEP_PX && p.y <= bar.bottom + ISLAND_KEEP_PX;
}

/**
 * The panes run to the window's bottom edge, in a Space and on the board alike (mockups/canvas-pane-clean.html, option 1), so the prompt
 * island floats over them and hides until it is called (canvas-space-split.css). "/" and ⌘K already focus it; this
 * adds the pointer: at the bottom edge `data-space-reveal` brings it up, and it leaves a moment after the pointer
 * moves away from it. Renders nothing.
 */
export function CanvasSpaceIslandReveal() {
  useEffect(() => {
    const bar = () => document.querySelector<HTMLElement>(".canvas-nl-bar");
    let leave: number | null = null;
    const stopLeave = () => {
      if (leave !== null) window.clearTimeout(leave);
      leave = null;
    };
    const onMove = (e: PointerEvent) => {
      const el = bar();
      if (!el) return;
      const p = { x: e.clientX, y: e.clientY };
      if (p.y >= window.innerHeight - ISLAND_EDGE_PX || (el.hasAttribute("data-space-reveal") && keepsIsland(p, el.getBoundingClientRect()))) {
        stopLeave();
        el.setAttribute("data-space-reveal", "");
        return;
      }
      if (el.hasAttribute("data-space-reveal") && leave === null) {
        leave = window.setTimeout(() => {
          leave = null;
          bar()?.removeAttribute("data-space-reveal");
        }, ISLAND_LEAVE_MS);
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      stopLeave();
      bar()?.removeAttribute("data-space-reveal");
    };
  }, []);
  return null;
}
