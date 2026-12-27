"use client";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useReactFlow, useStore, type Viewport } from "@xyflow/react";
import type { DeviceMode } from "@/lib/browser-viewport";
import { cameraFor, freeArea } from "../services/board-agent/board-draw";
import type { Rect } from "../services/board-agent/board-shapes";
import { canvasEaseOutQuint, canvasMotionDuration } from "../services/canvas-motion";

/** The names over the page, and the small pages under it, need room. */
const HEAD = 32;
const FOOT = 44;
const CAMERA_MS = 420;
/** Longer than the camera: the page lands on a view that stands still. */
const FLIGHT_MS = 560;

type Spot = Pick<DOMRect, "left" | "top" | "width">;

/** Moves a small page between its seat and the stage. It rests as `scale()` in its seat, at its full size. */
function fly(page: HTMLElement, from: Spot, to: Spot, radius: readonly [string, string], landed: () => void) {
  const seat = page.parentElement!.getBoundingClientRect();
  const at = (spot: Spot) => `translate(${spot.left - seat.left}px, ${spot.top - seat.top}px) scale(${spot.width / page.offsetWidth})`;
  page.getAnimations().forEach((it) => it.cancel());
  page.dataset.flying = "";
  const how = { duration: FLIGHT_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" } as const;
  // Apart from the move, which can then run off the main thread.
  const corner = page.animate({ borderRadius: [...radius] }, how);
  const move = page.animate({ transform: [at(from), at(to)] }, how);
  move.onfinish = () => {
    landed();
    // The real one is drawn under it first; else there is a white frame between the two.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (move.playState !== "finished") return;
      delete page.dataset.flying;
      move.cancel();
      corner.cancel();
    }));
  };
}

/** Another size: its small page grows onto the stage, the one before goes back to its seat, and the camera makes room. */
export function useCompareFlight({ frame, shelf, mode, box, open }: { frame: RefObject<HTMLElement | null>; shelf: RefObject<HTMLElement | null>; mode: DeviceMode; box: Rect; open: boolean }) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  /** Where the user had the camera, while it stands elsewhere. */
  const home = useRef<Viewport | null>(null);
  const last = useRef<{ mode: DeviceMode; box: Rect } | null>(null);
  const { x, y, w, h } = box;

  useLayoutEffect(() => {
    const now = flow.getViewport();
    const from = home.current ?? now;
    const free = freeArea(width, height, open);
    const target = cameraFor({ x, y, w, h }, from, { ...free, y: free.y + HEAD, h: Math.max(120, free.h - HEAD - FOOT) });
    const to = target ?? from;
    home.current = target ? from : null;
    if (to !== now) void flow.setViewport(to, { duration: canvasMotionDuration(CAMERA_MS), ease: canvasEaseOutQuint });

    const was = last.current;
    last.current = { mode, box: { x, y, w, h } };
    const stage = frame.current;
    if (!stage || !was || was.mode === mode) return;
    const pageOf = (it: DeviceMode) => shelf.current?.querySelector<HTMLElement>(`[data-mode="${it}"] .board-mini-page`);
    const [next, before] = [pageOf(mode), pageOf(was.mode)];
    const origin = stage.closest(".react-flow")?.getBoundingClientRect();
    if (!next || !before || !origin || canvasMotionDuration(FLIGHT_MS) === 0) {
      stage.removeAttribute("data-flying");
      return;
    }
    const onStage = (it: Rect, camera: Viewport): Spot => ({ left: origin.left + it.x * camera.zoom + camera.x, top: origin.top + it.y * camera.zoom + camera.y, width: it.w * camera.zoom });
    const seat = (page: HTMLElement) => page.parentElement!.getBoundingClientRect();
    // Still in the air from the last change: it turns where it is.
    const start = (page: HTMLElement, rest: Spot) => ("flying" in page.dataset ? page.getBoundingClientRect() : rest);
    const corner = (page: HTMLElement) => getComputedStyle(page).borderRadius;
    stage.setAttribute("data-flying", "");
    fly(before, start(before, onStage(was.box, now)), seat(before), ["6px", corner(before)], () => {});
    fly(next, start(next, seat(next)), onStage({ x, y, w, h }, to), [corner(next), "6px"], () => stage.removeAttribute("data-flying"));
  }, [flow, frame, shelf, mode, x, y, w, h, open, width, height]);

  useEffect(() => () => {
    if (home.current) void flow.setViewport(home.current, { duration: canvasMotionDuration(CAMERA_MS), ease: canvasEaseOutQuint });
    home.current = null;
  }, [flow]);
}
