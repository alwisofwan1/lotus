"use client";

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { ViewportFrame } from "@/lib/browser-viewport";
import {
  browserPreviewReachable,
  captureEmbeddedBrowserPreview,
  openEmbeddedBrowserPreview,
  setEmbeddedBrowserPreviewVisible,
  setEmbeddedBrowserPreviewZoom,
  syncEmbeddedBrowserPreviewBounds,
} from "@/lib/tauri/browser-preview";
import { pageIdOf } from "../domain/page-id";
import { hostOf } from "../domain/preview";
import { sizesBusy } from "../store/page-sizes-store";
import { askPage, isLivePage, markPageShown, pageFailed, pageOf, pageOpened, patchPage, usePage, usePagesReady, type Page } from "../store/pages";
import { PageRoomContext, placePage } from "./page-room";
import { useCovered } from "./use-covered";

// The page is a native browser drawn over the window: it is placed, never animated, and hidden
// whenever a Lotus popup would land on it.

/** How often a browser waiting for its local server asks again; a refused loopback port answers at once. */
const WAIT_POLL_MS = 1000;

/**
 * A load WebKit never finished: its failures (refused, interrupted, cancelled) never reach wry, so
 * the only sign is a start with no finish. Past this the bar says so and Reload loads it again.
 */
export const STALL_MS = 20_000;

/** A native browser call whose failure leaves nothing to undo; seen in the console, not as a crash. */
function quietly(action: Promise<unknown>): void {
  action.catch((reason: unknown) => console.warn("[Preview]", reason));
}

interface NativePageOptions {
  slot: string;
  url: string | null;
  /** The folder a `file://` page may load from. */
  root?: string;
  /** On screen: false parks the page (it draws above the DOM, so CSS cannot hide it). */
  active: boolean;
  /** Something is drawn in the page's place (its question, before / after): hidden at once, with no still. */
  aside: boolean;
  /** The page is being read at other sizes: placed when that is over. */
  sizing: boolean;
}

export interface NativePage {
  /** The box in the DOM that the native page covers. */
  box: RefObject<HTMLDivElement | null>;
  page: Page;
  /** The address is local and nothing listens there yet: the page opens once its server starts. */
  waiting: boolean;
  error: string | null;
  /** The page as it last looked, drawn in its place while it steps aside for a popup. */
  still: string | null;
  /** The device frame inside the box, relative to it; null in Auto. */
  device: ViewportFrame | null;
  /** Its box is in a part of the board nobody sees now: the page is hidden and may be closed to save memory. */
  away: boolean;
  /** The size of its box, as the page is laid out. */
  size: () => { width: number; height: number };
  /** Opens the address again. */
  again: () => void;
}

/** The native page of `slot`, kept over `box` and at `url` while it is on screen. */
export function useNativePage({ slot, url, root, active, aside, sizing }: NativePageOptions): NativePage {
  const box = useRef<HTMLDivElement>(null);
  const page = usePage(slot, url);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [still, setStill] = useState<string | null>(null);
  const [device, setDevice] = useState<ViewportFrame | null>(null);
  const [seenUrl, setSeenUrl] = useState(url);
  if (url !== seenUrl) {
    setSeenUrl(url);
    setError(null);
    setWaiting(false);
    setStill(null);
  }
  useLayoutEffect(() => askPage(slot, url), [slot, url]);
  const { room, parked } = useContext(PageRoomContext);
  // In a place that moves, nothing loads before it is known to be in view.
  const [away, setAway] = useState(room !== null);
  const near = active && !away;
  const covered = useCovered(box) || aside || parked;
  const ready = usePagesReady();

  /** Where the native page goes, and its zoom; null while its box is out of view. */
  const placement = useCallback(() => placePage(box.current!, pageOf(slot).view, room), [slot, room]);
  /** Moves the native page to its box (or frame) and sets its zoom. False: it is out of view. */
  const place = useCallback((): Promise<boolean> => {
    if (!box.current || sizesBusy(slot)) return Promise.resolve(true);
    const at = placement();
    if (room) queueMicrotask(() => setAway(!at));
    if (!at) return Promise.resolve(false);
    // The caption follows the native page once it has moved.
    return syncEmbeddedBrowserPreviewBounds(at.bounds, slot).then(() => {
      setDevice(at.frame);
      return setEmbeddedBrowserPreviewZoom(at.zoom, slot).then(() => true);
    });
  }, [placement, slot, room]);

  // Load (or navigate) the page. A new address navigates it in place: hiding it first left the box
  // blank between the two calls.
  useEffect(() => {
    if (!ready) return;
    if (!url || !near) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    if (!box.current) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const kept = pageOf(slot).opened === url;
    // Closed to save memory meanwhile, it asks again.
    askPage(slot, url);
    // On screen now, so never the one closed to make room; a closed page reloads when seen again.
    markPageShown(slot, true);
    if (kept) {
      // Back to a loaded page: show it as it was, logins and form input included.
      quietly(
        place()
          .then((inView) => setEmbeddedBrowserPreviewVisible(slot, inView))
          .then((shown) => {
            if (shown !== false) return;
            // Closed to save memory a moment ago.
            pageFailed(slot);
            if (live) setAttempt((n) => n + 1);
          }),
      );
    } else {
      const open = async () => {
        // Asked off the main thread; `live` is checked again after it, since leaving meanwhile
        // must not bring this page back over another one.
        const reach = await browserPreviewReachable(url).catch(() => "ok" as const);
        if (!live) return;
        setWaiting(reach === "refused");
        if (reach === "unknown-host") {
          // Said at once: WebKit drops this failure silently, and the last page would stay up.
          quietly(setEmbeddedBrowserPreviewVisible(slot, false));
          setError(`Can't find ${hostOf(url)}. Check the address or your connection.`);
          return;
        }
        if (reach === "refused") {
          // Asks for as long as this browser stays on the address; leaving stops it.
          quietly(setEmbeddedBrowserPreviewVisible(slot, false));
          retry = setTimeout(open, WAIT_POLL_MS);
          return;
        }
        const at = placement();
        if (!at) return setAway(true);
        // Before the call: a fast local page finishes before the call answers.
        patchPage(slot, { loading: true, stalled: false });
        try {
          await openEmbeddedBrowserPreview(url, at.bounds, slot, root, pageIdOf(slot));
          // Recorded even after leaving: the native page exists at this address now.
          pageOpened(slot, url);
          quietly(place());
        } catch (reason) {
          pageFailed(slot);
          if (live) setError(reason instanceof Error ? reason.message : String(reason));
        }
      };
      void open();
    }
    return () => {
      live = false;
      clearTimeout(retry);
      markPageShown(slot, false);
    };
  }, [slot, url, root, placement, place, attempt, near, ready]);

  // A new viewport or zoom: the page moves into its frame (or back to the box) without a reload.
  useEffect(() => {
    if (!url || !near || sizing || !isLivePage(slot)) return;
    quietly(place());
  }, [page.view, url, near, slot, place, sizing]);

  // Leaving hides the page but keeps it loaded.
  useEffect(() => () => quietly(setEmbeddedBrowserPreviewVisible(slot, false)), [slot]);

  // The box moves with the window and the drawer; the page follows it.
  useEffect(() => {
    if (!url) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (box.current) quietly(place());
      });
    };
    const observer = new ResizeObserver(sync);
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize", sync);
    // The Workbench slides in with a transform, which moves the box without resizing it.
    document.addEventListener("transitionend", sync);
    const stop = room && box.current ? room.watch(box.current, sync) : undefined;
    return () => {
      stop?.();
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", sync);
      document.removeEventListener("transitionend", sync);
    };
  }, [slot, url, place, room]);

  useEffect(() => {
    if (!page.loading || page.stalled) return;
    const timer = setTimeout(() => patchPage(slot, { stalled: true }), STALL_MS);
    return () => clearTimeout(timer);
  }, [slot, page.loading, page.stalled]);

  // A Lotus popup over the page: hide the page so the popup is seen and clickable, and show a
  // still of it in its place. The still is taken first, since a hidden page draws nothing. Also when
  // the page opens under a popup that is there already.
  const there = page.opened !== null;
  useEffect(() => {
    // Waiting or failed, the page is parked and must stay so: the DOM says why.
    if (!url || !near || waiting || error || !there) return;
    if (!covered) return quietly(setEmbeddedBrowserPreviewVisible(slot, true));
    // A page that asks cannot draw a still while it waits (takeSnapshot timed out every time), so
    // it steps aside at once; its still came with the question.
    if (aside) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    // A drag of the edge beside it: step aside at once. A still would take up to the capture
    // timeout, and meanwhile the live page re-lays itself out on every frame of the drag.
    if (box.current?.closest("[data-resizing]")) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    let live = true;
    void captureEmbeddedBrowserPreview(slot)
      .then((taken) => live && setStill(taken), () => {})
      .finally(() => {
        // Uncovered meanwhile: the page was shown again, so leave it.
        if (live) quietly(setEmbeddedBrowserPreviewVisible(slot, false));
      });
    return () => {
      live = false;
    };
  }, [slot, url, covered, aside, waiting, error, near, there]);

  const again = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);
  const size = useCallback(() => {
    const { width = 0, height = 0 } = box.current?.getBoundingClientRect() ?? {};
    const scale = room?.scale() ?? 1;
    return { width: width / scale, height: height / scale };
  }, [room]);
  return { box, page, waiting, error, still, device, away, size, again };
}
