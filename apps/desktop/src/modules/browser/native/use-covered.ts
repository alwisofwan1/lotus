"use client";

import { useEffect, useState, type RefObject } from "react";

/** How often a covered Preview looks again for its popup having gone. */
const COVERED_POLL_MS = 250;

const COVERS = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog[open],[data-radix-popper-content-wrapper],[data-covers-browser]';

type Checkable = Element & { checkVisibility?: (options: Record<string, boolean>) => boolean };
/** Drawn for the user: not under opacity 0, visibility hidden or a content-visibility skip. */
export function seen(node: Element): boolean {
  const check = (node as Checkable).checkVisibility;
  // Older engines: assume seen, so a popup is never drawn under the browser.
  if (!check) return true;
  return check.call(node, { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
}

/** Whether a Lotus popup overlaps `ref`; the native browser would draw over it. */
export function useCovered(ref: RefObject<HTMLElement | null>): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    let frame = 0;
    let poll: ReturnType<typeof setInterval> | undefined;
    const check = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      // No popup at all is the common case (a streaming reply mutates the DOM per token): no layout read.
      const nodes = document.querySelectorAll(COVERS);
      let hit = false;
      if (nodes.length > 0) {
        const r = el.getBoundingClientRect();
        hit = Array.from(nodes).some((node) => {
          if (el.contains(node)) return false;
          // Only a popup someone can see: an inactive mode stays mounted at opacity 0 with
          // content-visibility hidden, and a menu left open there still has its box (2026-11-17,
          // a Code pane's title menu covered the Preview for good, so each address showed a
          // still of the page before it).
          if (!seen(node)) return false;
          const p = node.getBoundingClientRect();
          return p.width > 0 && p.height > 0 && p.left < r.right && p.right > r.left && p.top < r.bottom && p.bottom > r.top;
        });
      }
      setCovered(hit);
      // A popup can leave by layout alone (an exit animation, a class or style change on an
      // ancestor) with nothing observed; while covered, look again until it has gone.
      if (hit && !poll) poll = setInterval(schedule, COVERED_POLL_MS);
      else if (!hit && poll) {
        clearInterval(poll);
        poll = undefined;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    // Popups mount and unmount, or open and close in place.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden", "class", "style", "data-state", "aria-hidden"] });
    check();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearInterval(poll);
    };
  }, [ref]);
  return covered;
}
