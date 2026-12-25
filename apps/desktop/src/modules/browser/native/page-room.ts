"use client";

import { createContext } from "react";

import { viewportFrame, type Rect, type ViewportFrame } from "@/lib/browser-viewport";
import type { BrowserView } from "../domain/view";

/** A place that moves its browsers and draws them larger or smaller: a Canvas. */
export interface PageRoom {
  /** How much larger than laid out it draws them now. */
  scale: () => number;
  /** The part of `at` (window px) that a page may cover; null: nothing of it is in view. */
  visible: (at: Rect, box: HTMLElement) => Rect | null;
  /** Calls `moved` each time `box` may be somewhere else; returns the way to stop. */
  watch: (box: HTMLElement, moved: () => void) => () => void;
}

interface PageRoomNow {
  /** Null: the box stays where it is laid out, as in Chat and in Code. */
  room: PageRoom | null;
  /** The pages step aside now: their box is being dragged, or something lies over all of them. */
  parked: boolean;
}
/** Given by the place a browser is in. */
export const PageRoomContext = createContext<PageRoomNow>({ room: null, parked: false });

export interface PagePlacement {
  /** Where the native page goes, in window px. */
  bounds: Rect;
  zoom: number;
  /** The device frame inside the box, relative to it and as laid out; null in Auto. */
  frame: ViewportFrame | null;
}

/** A page smaller than this cannot be shown (WebKit). */
const MIN_SIDE = 120;

/** Where a page goes over `box`: all of it, or the device frame inside it. Null: it is out of view. */
export function placePage(box: HTMLElement, { mode, rotated, zoom }: BrowserView, room: PageRoom | null): PagePlacement | null {
  const r = box.getBoundingClientRect();
  if (!room) {
    const all = { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.max(MIN_SIDE, r.width), height: Math.max(MIN_SIDE, r.height) };
    const frame = viewportFrame(mode, rotated, all);
    if (!frame) return { bounds: all, zoom, frame: null };
    return {
      bounds: { x: frame.x, y: frame.y, width: Math.max(MIN_SIDE, frame.width), height: Math.max(MIN_SIDE, frame.height) },
      zoom: frame.scale,
      frame: { ...frame, x: frame.x - all.x, y: frame.y - all.y },
    };
  }
  // The frame is found as laid out, so it stays the same frame at every scale. The page's zoom goes
  // with the scale: the board makes it smaller, the page itself does not notice.
  const scale = room.scale();
  const laid = { x: 0, y: 0, width: r.width / scale, height: r.height / scale };
  const frame = viewportFrame(mode, rotated, laid);
  const at = frame ?? laid;
  const bounds = room.visible({ x: r.x + at.x * scale, y: r.y + at.y * scale, width: at.width * scale, height: at.height * scale }, box);
  return bounds && { bounds, zoom: (frame?.scale ?? zoom) * scale, frame };
}
