"use client";
import { useMemo } from "react";
import { useStoreApi } from "@xyflow/react";
import type { PageRoom } from "@/modules/browser/native/page-room";
import { getDockedOccluderRects, subscribeDockedOccluders } from "../services/canvas-occlusion-store";
import { canvasBrowserBoundsSyncDelayMs, canvasVisibleBrowserBoundsFromRects } from "../services/viewport/canvas-viewport-policy";

const windowRect = () => ({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
/** The part of the window the board is in. */
const boardRect = (box: HTMLElement) => box.closest(".canvas-center")?.getBoundingClientRect() ?? windowRect();

/**
 * Where a browser's page may draw on the board. It is a native view above the window, so it is told
 * each time the board moves or zooms, and is cut where the board ends or a bar lies over it.
 */
export function useCanvasPageRoom(hidden: boolean): PageRoom {
  const flow = useStoreApi();
  return useMemo<PageRoom>(() => {
    const scale = () => flow.getState().transform[2] || 1;
    return {
      scale,
      visible: ({ x, y, width, height }, box) => {
        if (hidden) return null;
        const at = canvasVisibleBrowserBoundsFromRects({ left: x, top: y, right: x + width, bottom: y + height }, boardRect(box), windowRect(), getDockedOccluderRects());
        return at.parked ? null : { x: at.x, y: at.y, width: at.width, height: at.height };
      },
      watch: (box, moved) => watchBox(box, scale, moved),
    };
  }, [flow, hidden]);
}

function watchBox(box: HTMLElement, scale: () => number, moved: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let told: number | null = null;
  let last = "";
  const look = () => {
    timer = undefined;
    const rects = [box.getBoundingClientRect(), boardRect(box), ...getDockedOccluderRects()];
    const now = JSON.stringify([scale(), window.innerWidth, window.innerHeight, ...rects.flatMap((r) => [r.left, r.top, r.right, r.bottom])]);
    if (now === last) return;
    last = now;
    told = performance.now();
    moved();
  };
  const soon = () => {
    timer ??= setTimeout(look, canvasBrowserBoundsSyncDelayMs(performance.now(), told));
  };
  const sizes = new ResizeObserver(soon);
  const moves = new MutationObserver(soon);
  const node = box.closest(".react-flow__node");
  const board = box.closest(".canvas-center");
  for (const el of [node, board]) if (el) sizes.observe(el);
  // The board and its nodes move by their inline transform.
  for (const el of [box.closest(".react-flow__viewport"), node]) if (el) moves.observe(el, { attributes: true, attributeFilter: ["style", "class"] });
  window.addEventListener("scroll", soon, true);
  // A node that comes in with an animation ends at another size than it began.
  document.addEventListener("animationend", soon);
  const docks = subscribeDockedOccluders(soon);
  soon();
  return () => {
    clearTimeout(timer);
    sizes.disconnect();
    moves.disconnect();
    window.removeEventListener("scroll", soon, true);
    document.removeEventListener("animationend", soon);
    docks();
  };
}
