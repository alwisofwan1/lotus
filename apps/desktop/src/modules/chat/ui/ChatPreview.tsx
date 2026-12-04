"use client";

import { ChevronLeft, ChevronRight, CircleAlert, Download, Ellipsis, House, Lock, MousePointerClick, X } from "lucide-react";
import { ReloadIcon } from "@/components/icons/ReloadIcon";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import {
  browserPreviewReachable,
  browserPreviewSlotSuffix,
  captureEmbeddedBrowserPreview,
  closeEmbeddedBrowserPreview,
  goBackEmbeddedBrowserPreview,
  goForwardEmbeddedBrowserPreview,
  listenBrowserAnnotationEvents,
  listenBrowserPreviewFindKey,
  listenBrowserPreviewZoomKey,
  listenBrowserDownload,
  showBrowserDownload,
  type BrowserDownload,
  listenBrowserDialog,
  answerBrowserDialog,
  openBrowserDialogs,
  type BrowserDialog,
  listenBrowserPreviewLoad,
  listenBrowserPreviewTitle,
  openEmbeddedBrowserPreview,
  answerBrowserAgentView,
  inspectEmbeddedBrowserPreview,
  listenBrowserAgentView,
  reloadEmbeddedBrowserPreview,
  setEmbeddedBrowserPreviewZoom,
  setEmbeddedBrowserPreviewVisible,
  startEmbeddedBrowserAnnotationMode,
  stopEmbeddedBrowserAnnotationMode,
  syncEmbeddedBrowserPreviewBounds,
  type BrowserAnnotationPayload,
  type BrowserReader,
} from "@/lib/tauri/browser-preview";
import { BrowserAgentAskBar, BrowserAgentChip, BrowserAgentEye, useBrowserAgent } from "./BrowserAgentControl";
import { BrowserCommandList, commandOptionId, COMMAND_LIST_ID } from "./BrowserCommandList";
import { BrowserFindField } from "./BrowserFindField";
import { commandItems, type CommandItem } from "../domain/command-bar";
import { BrowserDialogCard } from "./BrowserDialogCard";
import { ProblemsChip, ProblemsPanel, usePageLogs } from "./BrowserProblems";
import { isDevAddress } from "@/modules/chat/domain/page-problems";
import type { ShownPage } from "../domain/page-context";
import { readQuotes, writeQuotes } from "../domain/quotes";
import { BrowserViewStrip, DEFAULT_VIEW, MODE_ICON, STRIP_INLINE_MIN_WIDTH, type BrowserView } from "./BrowserViewStrip";
import { applyViewChange, stepZoom, viewportCssSize, viewportFrame, zoomLabel, type ViewportFrame } from "@/lib/browser-viewport";

import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";
import { useSurfaceVisible } from "@/lib/surface-visible";
import { openExternalLink, openPathReference } from "@/lib/tauri-api";
import { useAriaKeyShortcuts, useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import { addressHint, addressOf, awayFromHome, externalTarget, pickPlace, touchBrowser, type Pick, type SentPick } from "../domain/preview";

// Mockup: mockups/lotus-chat.fig, pages "05d Preview" and "05e Preview · Compare", option C (#284).
// The page is a native browser drawn over the window: it is placed, never animated, and hidden
// whenever a Lotus popup would land on it.

/** What the bar shows while not being edited: a page in the chat's folder by its path there. */
export function shownAddress(url: string, root?: string): string {
  if (!/^file:\/\//i.test(url)) return url;
  let path = url.slice(7);
  try {
    path = decodeURI(path);
  } catch {
    // shown as written
  }
  const base = root?.replace(/\/+$/, "");
  return base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The agent's colour, for the button it pressed. */
function agentTone(doing: { color: string } | null): CSSProperties | undefined {
  return doing ? ({ "--agent": doing.color } as CSSProperties) : undefined;
}

/**
 * A step the person asked for that did not happen (#370): one red chip in the bar, and Retry does
 * it again. Internal steps (placing, showing, hiding the page) stay `quietly`, in the console.
 */
interface Failed {
  what: string;
  retry: () => void;
}

/** A native browser call whose failure leaves nothing to undo; seen in the console, not as a crash. */
function quietly(action: Promise<unknown>): void {
  action.catch((reason: unknown) => console.warn("[Preview]", reason));
}

// Browsers stay loaded per chat across stage toggles and chat switches, the last three used,
// with the address each was opened at. A pinned slot (a Code pane's browser) is on screen beside
// others, so it is never evicted; its owner closes it.
let loaded: string[] = [];
const pinnedSlots = new Set<string>();
const openedAt = new Map<string, string>();
/** Each browser's home (#372): the first page it opened, until "Make this home" moves it. */
const homeOf = new Map<string, string>();
/** Each browser's viewport and zoom (#371), kept across hides like its page. */
const viewOf = new Map<string, BrowserView>();
const isLoaded = (slot: string) => loaded.includes(slot) || pinnedSlots.has(slot);

/**
 * Closes the kept browser of every chat no longer in `liveThreadIds` (deleted, or archived): a
 * hidden browser still holds its memory, and it would wait for three newer ones to be evicted.
 * Only chat browsers are in `loaded`; a Code pane's pinned browser is closed by its pane.
 */
export function pruneChatBrowsers(liveThreadIds: readonly string[]): void {
  const live = new Set(liveThreadIds);
  const gone = loaded.filter((slot) => !live.has(slot));
  if (gone.length === 0) return;
  loaded = loaded.filter((slot) => live.has(slot));
  for (const slot of gone) {
    openedAt.delete(slot);
    homeOf.delete(slot);
    viewOf.delete(slot);
    quietly(closeEmbeddedBrowserPreview(slot));
  }
}

/** How often a Preview waiting for its local server asks again; a refused loopback port answers at once. */
const WAIT_POLL_MS = 1000;

/**
 * A load WebKit never finished: its failures (refused, interrupted, cancelled) never reach wry, so
 * the only sign is a start with no finish. Past this the bar says so and Reload loads it again.
 */
export const STALL_MS = 20_000;

interface BrowserSurfaceProps {
  /** The native browser's slot: one browser per slot, kept loaded across hides. */
  slot: string;
  url: string | null;
  /** The chat's folder: a `file://` page may load from inside it. */
  root?: string;
  /** The address the chat mentioned, offered while nothing is open. */
  detected: { url: string; command: string | null } | null;
  onNavigate: (url: string) => void;
  onPick: (payload: BrowserAnnotationPayload) => void;
  /** On screen: false parks the native browser (it draws above the page, so CSS cannot hide it). */
  active?: boolean;
  /** Never evicted by the three-browser cap; for browsers shown side by side. */
  pinned?: boolean;
  /** Where the address bar draws; absent = the Workbench header's slot, or above the page. */
  barSlot?: Element | null;
  /** Drawn in the bar before Pick (a Code pane's link chip). */
  barExtra?: ReactNode;
  /** ⌘⇧C toggles picking here; false when another browser on screen owns the shortcut. */
  shortcut?: boolean;
  /** The agent(s) next to this browser, who may use it as Settings › Browser allows (steps 7, 7b); absent = no eye. */
  reader?: BrowserReader;
  /** The name the agent's cursor shows in the page when no pane names it ("Claude"). */
  agentName?: string;
  /** Code panes: open this page in a second Browser pane beside this one. Absent: no button. */
  onOpenBeside?: (url: string) => void;
  /** "Ask agent" on a page problem (#375): hands its text to the agent's input. Absent: no button. */
  onAsk?: (text: string) => void;
  /** The page shown, once it has loaded; null while there is none (#377: the composer's page chip). */
  onShown?: (page: ShownPage | null) => void;
}

/** The Chat Preview's browser, reused by Code mode's Browser pane (plans/code-browser-redesign). */
export function BrowserSurface({ slot, url, root, detected, onNavigate, onPick, active: asked = true, pinned = false, barSlot, barExtra, shortcut = true, reader, agentName = "Agent", onOpenBeside, onAsk, onShown }: BrowserSurfaceProps) {
  // A hidden mode or parked shell keeps this mounted at opacity 0; the native browser must park too.
  const surfaceVisible = useSurfaceVisible();
  const active = asked && surfaceVisible;
  const keyLabel = useFormatShortcut();
  const ariaKeys = useAriaKeyShortcuts();
  // ⌥⌘I on a Mac; Ctrl+Shift+I elsewhere, as in other browsers (Ctrl+Alt is AltGr there).
  const inspectKeys = keyLabel("⌘") === "⌘" ? "⌥⌘I" : keyLabel("⇧⌘I");
  const page = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(url ?? "");
  const [seenUrl, setSeenUrl] = useState(url);
  /** Where the page really is now: links and Back move it away from `url`, the address asked for. */
  const [here, setHere] = useState<string | null>(null);
  /** The page's own name (`document.title`); cleared when another page starts loading. */
  const [title, setTitle] = useState<string | null>(null);
  const hereRef = useRef(here);
  useEffect(() => {
    hereRef.current = here;
  });
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The address is local and nothing listens there yet: the page opens once its server starts. */
  const [waiting, setWaiting] = useState(false);
  /** The page as it last looked, drawn in its place while the browser steps aside for a popup. */
  const [frame, setFrame] = useState<string | null>(null);
  /** A page is on its way: a second Reload now would cancel it (WebKit -999), so it waits. */
  const [loading, setLoading] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  /** The last download in this page (#374); it stays until the next page loads. */
  const [download, setDownload] = useState<BrowserDownload | null>(null);
  /** The page's alert, confirm or prompt (#374): the bar asks it until the human answers. */
  const [dialog, setDialog] = useState<BrowserDialog | null>(null);
  const [dialogText, setDialogText] = useState("");
  /** Runs a step the person asked for; a failure shows as the red chip, with Retry. */
  const tried = useCallback((what: string, step: () => Promise<unknown>) => {
    const run = () => {
      setFailed(null);
      step().catch((reason: unknown) => {
        console.warn("[Preview]", what, reason);
        setFailed({ what, retry: run });
      });
    };
    run();
  }, []);
  const answerDialog = (ok: boolean) => {
    if (!dialog) return;
    const { id, kind } = dialog;
    // Gone at once; the page's next question, if any, arrives as a new one.
    setDialog(null);
    tried("answer the page", () => answerBrowserDialog(id, ok, kind === "prompt" ? dialogText : undefined));
  };
  // A page's question floats over the page, so the native page steps aside for a still of itself.
  const asking = dialog !== null;
  const covered = useCovered(page) || asking;
  const [view, setViewState] = useState<BrowserView>(() => viewOf.get(slot) ?? DEFAULT_VIEW);
  const [home, setHome] = useState<string | null>(() => homeOf.get(slot) ?? null);
  const [viewSlot, setViewSlot] = useState(slot);
  if (slot !== viewSlot) {
    setViewSlot(slot);
    setViewState(viewOf.get(slot) ?? DEFAULT_VIEW);
    setHome(homeOf.get(slot) ?? null);
  }
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  const setView = (next: BrowserView) => {
    viewOf.set(slot, next);
    viewRef.current = next;
    setViewState(next);
  };
  const setViewLatest = useRef(setView);
  useLayoutEffect(() => {
    setViewLatest.current = setView;
  });
  /** The device frame inside the page box, relative to it; null in Auto. */
  const [device, setDevice] = useState<ViewportFrame | null>(null);
  /** ⋯ is open: the bar shows the view strip instead of the address. */
  const [tuning, setTuning] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  if (tuning && (!url || slot !== viewSlot)) setTuning(false);
  /** ⌘F is open: the address is the find field. `findTurn` grows on each ⌘F, to select its text. */
  const [finding, setFinding] = useState(false);
  const [findTurn, setFindTurn] = useState(0);
  /** Words the find field starts with (the command bar's "Find … on this page"). */
  const [findSeed, setFindSeed] = useState("");
  /** The command bar's highlighted item. */
  const [picked, setPicked] = useState(0);
  const addressBox = useRef<HTMLDivElement>(null);
  if (finding && (!url || slot !== viewSlot)) setFinding(false);
  const openFind = useCallback((seed = "") => {
    setFindSeed(seed);
    setTuning(false);
    setFinding(true);
    setFindTurn((n) => n + 1);
  }, []);
  const moreButton = useRef<HTMLButtonElement>(null);
  const closeStrip = () => {
    setTuning(false);
    requestAnimationFrame(() => moreButton.current?.focus({ preventScroll: true }));
  };
  /** The bar's width decides where the strip goes: in the bar, or a row under it. */
  const [barEl, setBarEl] = useState<HTMLFormElement | null>(null);
  const [barWidth, setBarWidth] = useState(Infinity);
  useEffect(() => {
    if (!barEl) return;
    const observer = new ResizeObserver(([entry]) => setBarWidth(entry.contentRect.width));
    observer.observe(barEl);
    return () => observer.disconnect();
  }, [barEl]);
  const stripInline = barWidth >= STRIP_INLINE_MIN_WIDTH;
  // The agent opens an address as if it was typed here (`go` is declared below; the ref keeps it fresh).
  const goRef = useRef<(value: string) => void>(() => {});
  const agentGo = useCallback((value: string) => goRef.current(value), []);
  const agent = useBrowserAgent(slot, reader, Boolean(url), agentName, here ?? url ?? null, agentGo);
  // Problems are for a page the human builds: a public site gets no chip, no panel and no reads.
  const devPage = isDevAddress(here ?? url);
  const logs = usePageLogs(slot, devPage && active && !waiting && !error);
  // The page chip (#377) follows what is really on screen: the page's own address and name.
  const shownUrl = url && active && !waiting && !error && title ? (here ?? url) : null;
  const shownRef = useRef(onShown);
  useEffect(() => {
    shownRef.current = onShown;
  });
  useEffect(() => {
    shownRef.current?.(shownUrl ? { url: shownUrl, title } : null);
  }, [shownUrl, title]);
  useEffect(() => () => shownRef.current?.(null), []);
  const agentStep = agent.doing?.verb;
  // Parked (another folder, focus mode): a pick mode left on would catch the next page's clicks.
  if (!active && picking) setPicking(false);
  /** The Workbench header's slot: the bar draws there, on the tabs' row. Without a Workbench it stays above the page. */
  const [drawerSlot, setDrawerSlot] = useState<Element | null>(null);
  const findSlot = useCallback((el: HTMLElement | null) => setDrawerSlot(el?.closest(".chat-changes")?.querySelector(".chat-drawer-slot") ?? null), []);
  const barTarget = barSlot !== undefined ? barSlot : drawerSlot;
  if (url !== seenUrl) {
    setSeenUrl(url);
    setTyped(url ?? "");
    setHere(null);
    setTitle(null);
    setError(null);
    setFrame(null);
    setWaiting(false);
    setLoading(false);
    setStalled(false);
    setFailed(null);
    setDownload(null);
  }

  /** The page box, or the device frame inside it: where the native page goes, and its zoom. */
  const placement = useCallback(() => {
    const r = page.current!.getBoundingClientRect();
    const box = { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.max(120, r.width), height: Math.max(120, r.height) };
    const { mode, rotated, zoom } = viewRef.current;
    const frame = viewportFrame(mode, rotated, box);
    return frame
      ? { bounds: { x: frame.x, y: frame.y, width: Math.max(120, frame.width), height: Math.max(120, frame.height) }, zoom: frame.scale, frame: { ...frame, x: frame.x - box.x, y: frame.y - box.y } }
      : { bounds: box, zoom, frame: null };
  }, []);
  const bounds = useCallback(() => placement().bounds, [placement]);
  /** Moves the native page to its box (or frame) and sets its zoom. */
  const place = useCallback(() => {
    if (!page.current) return Promise.resolve();
    const { bounds: at, zoom, frame } = placement();
    // The caption follows the native page once it has moved.
    return syncEmbeddedBrowserPreviewBounds(at, slot).then(() => {
      setDevice(frame);
      return setEmbeddedBrowserPreviewZoom(zoom, slot);
    });
  }, [placement, slot]);

  // Load (or navigate) this chat's browser. A new address navigates the browser in place: hiding
  // it first left the box blank between the two calls.
  useEffect(() => {
    if (!url || !active) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    if (!page.current) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const kept = isLoaded(slot) && openedAt.get(slot) === url;
    if (pinned) pinnedSlots.add(slot);
    else {
      const { loaded: next, evicted } = touchBrowser(loaded, slot);
      loaded = next;
      for (const id of evicted) {
        openedAt.delete(id);
        quietly(closeEmbeddedBrowserPreview(id));
      }
    }
    if (kept) {
      // Back to a loaded page: show it as it was, logins and form input included.
      quietly(place().then(() => setEmbeddedBrowserPreviewVisible(slot, true)));
    } else {
      const open = async () => {
        // Asked off the main thread; `live` is checked again after it, since leaving meanwhile
        // must not bring this browser back over another chat.
        const reach = await browserPreviewReachable(url).catch(() => "ok" as const);
        if (!live) return;
        setWaiting(reach === "refused");
        if (reach === "unknown-host") {
          // Said at once: WebKit drops this failure silently, and the last page would stay up.
          quietly(setEmbeddedBrowserPreviewVisible(slot, false));
          setError(`Can't find ${host(url)}. Check the address or your connection.`);
          return;
        }
        if (reach === "refused") {
          // Asks for as long as this chat's Preview stays on the address; leaving stops it.
          quietly(setEmbeddedBrowserPreviewVisible(slot, false));
          retry = setTimeout(open, WAIT_POLL_MS);
          return;
        }
        try {
          await openEmbeddedBrowserPreview(url, bounds(), slot, root);
          // Recorded even after leaving: the browser exists at this address now.
          openedAt.set(slot, url);
          if (!homeOf.has(slot)) homeOf.set(slot, url);
          if (live) setHome(homeOf.get(slot) ?? null);
          quietly(place());
          if (live) setLoading(true);
        } catch (reason) {
          loaded = loaded.filter((id) => id !== slot);
          pinnedSlots.delete(slot);
          openedAt.delete(slot);
          if (live) setError(reason instanceof Error ? reason.message : String(reason));
        }
      };
      void open();
    }
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [slot, url, root, bounds, place, attempt, active, pinned]);

  // A new viewport or zoom: the page moves into its frame (or back to the box) without a reload.
  useEffect(() => {
    if (!url || !active || !isLoaded(slot)) return;
    quietly(place());
  }, [view, url, active, slot, place]);

  // Leaving the chat (or closing the Preview) hides its browser but keeps it loaded.
  useEffect(() => () => quietly(setEmbeddedBrowserPreviewVisible(slot, false)), [slot]);

  // The page box moves with the window and the drawer; the browser follows it.
  useEffect(() => {
    if (!url) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (page.current) quietly(place());
      });
    };
    const observer = new ResizeObserver(sync);
    if (page.current) observer.observe(page.current);
    window.addEventListener("resize", sync);
    // The Workbench slides in with a transform, which moves the box without resizing it.
    document.addEventListener("transitionend", sync);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", sync);
      document.removeEventListener("transitionend", sync);
    };
  }, [slot, url, place]);

  // What WebKit says of this chat's page: started (committed) and finished.
  useEffect(() => {
    if (!url) return;
    const suffix = browserPreviewSlotSuffix(slot);
    let unlisten: (() => void) | undefined;
    let live = true;
    void listenBrowserPreviewLoad(({ label, phase, url: at }) => {
      if (!label.endsWith(suffix)) return;
      if (at && /^(https?|file):/i.test(at)) setHere(at);
      // A new document: the last page's name no longer fits. A same-page link keeps it, so it is
      // cleared only when the address really changes.
      if (phase === "started" && at) setTitle((was) => (was && at !== hereRef.current ? null : was));
      setLoading(phase === "started");
      setStalled(false);
      // A download never commits a page, so a page that starts is the next one: the chip goes.
      if (phase === "started") setDownload((was) => (was && was.phase !== "started" ? null : was));
    }).then((un) => (live ? (unlisten = un) : safeTauriUnlisten(un)));
    let unlistenDownload: (() => void) | undefined;
    void listenBrowserDownload((saved) => {
      if (saved.label.endsWith(suffix)) setDownload(saved);
    }).then((un) => (live ? (unlistenDownload = un) : safeTauriUnlisten(un)));
    let unlistenDialog: (() => void) | undefined;
    void listenBrowserDialog((note) => {
      if (!note.label.endsWith(suffix)) return;
      if (note.phase === "open") {
        const asked: BrowserDialog = { label: note.label, id: note.id, kind: note.kind, message: note.message, value: note.value, origin: note.origin, agent: note.agent };
        setDialog(asked);
        setDialogText(asked.value ?? "");
        // The page as it was when it asked; an older still could show another page.
        setFrame(note.still ?? null);
      } else {
        setDialog((was) => (was && was.id === note.id ? null : was));
      }
    }).then((un) => {
      if (!live) return safeTauriUnlisten(un);
      unlistenDialog = un;
      // A question that opened before this Preview mounted (a UI reload, a switch back to the
      // chat): the page still waits, so show it. A newer one from the event wins.
      void openBrowserDialogs()
        .then((open) => {
          const asked = open.find((d) => d.label.endsWith(suffix));
          if (!live || !asked) return;
          setDialog((was) => {
            if (was) return was;
            setDialogText(asked.value ?? "");
            setFrame(asked.still ?? null);
            return { ...asked, still: undefined };
          });
        })
        .catch(() => {});
    });
    let unlistenTitle: (() => void) | undefined;
    void listenBrowserPreviewTitle((label, named) => {
      if (label.endsWith(suffix)) setTitle(named);
    }).then((un) => (live ? (unlistenTitle = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(unlisten);
      safeTauriUnlisten(unlistenTitle);
      safeTauriUnlisten(unlistenDownload);
      safeTauriUnlisten(unlistenDialog);
    };
  }, [slot, url]);

  // ⌘+ / ⌘− / ⌘0 while the page has the keyboard zoom this page, as in other browsers. Elsewhere
  // they stay Lotus's Interface size. A device frame fits itself, so there they do nothing.
  useEffect(() => {
    const suffix = browserPreviewSlotSuffix(slot);
    let unlisten: (() => void) | undefined;
    let live = true;
    void listenBrowserPreviewZoomKey((label, step) => {
      const now = viewRef.current;
      if (!label.endsWith(suffix) || now.mode !== "auto") return;
      setViewLatest.current({ ...now, zoom: step === 0 ? 1 : stepZoom(now.zoom, step === 1 ? "in" : "out") });
    }).then((un) => (live ? (unlisten = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(unlisten);
    };
  }, [slot]);

  // An agent's lotus_browser_viewport: the same change the view strip makes, then what it shows.
  useEffect(() => {
    const suffix = browserPreviewSlotSuffix(slot);
    let unlisten: (() => void) | undefined;
    let live = true;
    void listenBrowserAgentView(({ label, id, view: change }) => {
      if (!label.endsWith(suffix)) return;
      const next = applyViewChange(viewRef.current, change);
      setViewLatest.current(next);
      const box = page.current?.getBoundingClientRect() ?? { width: 0, height: 0 };
      const size = viewportCssSize(next, box);
      quietly(answerBrowserAgentView(id, { mode: next.mode, rotated: next.rotated, zoom: next.mode === "auto" ? next.zoom : "fit", ...size }));
    }).then((un) => (live ? (unlisten = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(unlisten);
    };
  }, [slot]);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setStalled(true), STALL_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  // A Lotus popup over the page: hide the browser so the popup is seen and clickable, and show a
  // still of the page in its place. The still is taken first, since a hidden browser draws nothing.
  useEffect(() => {
    // Waiting or failed, the browser is parked and must stay so: the DOM says why.
    if (!url || !active || waiting || error || !isLoaded(slot)) return;
    if (!covered) return quietly(setEmbeddedBrowserPreviewVisible(slot, true));
    // The page asks: it cannot draw a still while it waits (takeSnapshot timed out every time), so
    // step aside at once; the still came with the question.
    if (asking) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    // A drag of the Workbench edge: step aside at once. A still would take up to the capture
    // timeout, and meanwhile the live page re-lays itself out on every frame of the drag.
    if (page.current?.closest(".chat-page[data-resizing]")) return quietly(setEmbeddedBrowserPreviewVisible(slot, false));
    let live = true;
    void captureEmbeddedBrowserPreview(slot)
      .then((still) => live && setFrame(still), () => {})
      .finally(() => {
        // Uncovered meanwhile: the browser was shown again, so leave it.
        if (live) quietly(setEmbeddedBrowserPreviewVisible(slot, false));
      });
    return () => {
      live = false;
    };
  }, [slot, url, covered, asking, waiting, error, active]);


  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  });
  useEffect(() => {
    if (!picking) return;
    let unlisten: (() => void) | undefined;
    let live = true;
    void listenBrowserAnnotationEvents((payload) => {
      setPicking(false);
      if (payload.action !== "cancel") pickRef.current(payload);
    }).then((un) => (live ? (unlisten = un) : safeTauriUnlisten(un)));
    startEmbeddedBrowserAnnotationMode(slot).catch((reason: unknown) => {
      console.warn("[Preview]", "start picking", reason);
      if (!live) return;
      setPicking(false);
      setFailed({ what: "start picking", retry: () => setPicking(true) });
    });
    return () => {
      live = false;
      safeTauriUnlisten(unlisten);
      quietly(stopEmbeddedBrowserAnnotationMode(slot));
    };
  }, [picking, slot]);

  useEffect(() => {
    if (!url || !active || !shortcut) return;
    const onKey = (event: KeyboardEvent) => {
      // A mode kept mounted at opacity 0 still listens: only the browser someone can see takes it.
      if (page.current && !seen(page.current)) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        setPicking((p) => !p);
      } else if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind();
      } else if (event.code === "KeyI" && ((event.metaKey && event.altKey && !event.ctrlKey) || (event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey))) {
        // `code`: ⌥ turns the I into another character on a Mac.
        event.preventDefault();
        tried("open the inspector", () => inspectEmbeddedBrowserPreview(slot));
      } else if (event.code === "KeyJ" && ((event.metaKey && event.altKey && !event.ctrlKey) || (event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey))) {
        // The page's problems (#375), the same chord family as the inspector.
        event.preventDefault();
        setProblemsOpen((on) => !on);
      } else if (event.key === "Escape") setPicking(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [url, active, shortcut, openFind, slot, tried]);

  // ⌘F pressed inside the page: the page has the keyboard, so it tells Rust, which tells us.
  useEffect(() => {
    if (!url || !active || !shortcut) return;
    const suffix = browserPreviewSlotSuffix(slot);
    let unlisten: (() => void) | undefined;
    let live = true;
    void listenBrowserPreviewFindKey((label) => {
      if (label.endsWith(suffix)) openFind();
    }).then((un) => (live ? (unlisten = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(unlisten);
    };
  }, [slot, url, active, shortcut, openFind]);

  const openOutside = () => {
    const now = here ?? url;
    const target = now ? externalTarget(now) : null;
    if (target?.kind === "web") tried("open it outside", () => openExternalLink(target.url));
    // The path is absolute, so the folder argument is never used to resolve it.
    else if (target?.kind === "file") tried("open it outside", () => openPathReference(target.path, "/"));
  };

  // A failed open is retried; a page loads again (Rust re-requests one that never arrived);
  // while waiting the poll already asks every second.
  const [reloadTurns, setReloadTurns] = useState(0);
  const reload = () => {
    if (error) {
      setError(null);
      setAttempt((n) => n + 1);
    } else if (!waiting && (!loading || stalled)) {
      setLoading(true);
      setStalled(false);
      tried("reload", () => reloadEmbeddedBrowserPreview(slot));
    }
  };
  const busy = loading && !stalled;

  const go = (value: string) => {
    const next = addressOf(value);
    // The same address again is a reload: as state it changes nothing, so nothing would load.
    if (next === (here ?? url)) reload();
    // Back to the address asked for after the page moved away: load it again.
    else if (next === url) {
      openedAt.delete(slot);
      setHere(null);
      setAttempt((n) => n + 1);
    }
    else if (next) onNavigate(next);
  };
  useEffect(() => {
    goRef.current = go;
  });

  const away = Boolean(home && awayFromHome(here, home));
  const commands = editing ? commandItems(typed, { here: here ?? url ?? null, home, away, mode: view.mode }, addressOf) : [];
  const current = commands.length ? commands[Math.min(picked, commands.length - 1)] : null;
  const leaveAddress = () => (document.activeElement as HTMLElement | null)?.blur();
  const runCommand = (item: CommandItem) => {
    if (item.kind === "find") {
      openFind(item.query);
      return;
    }
    leaveAddress();
    if (item.kind === "viewport") setView({ ...view, mode: item.mode, rotated: false });
    else go(item.url);
  };

  const strip = (
    <BrowserViewStrip
      view={view}
      onView={setView}
      onDone={closeStrip}
      onMakeHome={
        here && awayFromHome(here, home)
          ? () => {
              homeOf.set(slot, here);
              setHome(here);
            }
          : undefined
      }
      onOpenOutside={url && externalTarget(here ?? url) ? openOutside : undefined}
      onInspect={url && !waiting && !error ? () => tried("open the inspector", () => inspectEmbeddedBrowserPreview(slot)) : undefined}
      inspectKeys={inspectKeys}
      onOpenBeside={
        onOpenBeside
          ? (here ?? url)
            ? () => {
                closeStrip();
                onOpenBeside((here ?? url)!);
              }
            : null
          : undefined
      }
    />
  );

  const bar = (
      <form
        ref={setBarEl}
        className="chat-stage-bar"
        aria-label="Preview address"
        // The page waits for an answer: a move from the bar would leave it waiting.
        inert={dialog !== null}
        data-asking={dialog ? "" : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          // The question's own keys answer it; the address is not there.
          if (dialog) return;
          if (current) runCommand(current);
          else go(typed);
        }}
      >
        {tuning && stripInline && !dialog ? strip : (
        <>
        <button type="button" className="chat-stage-nav" aria-label="Back" disabled={!url} data-agent={agentStep === "back" || undefined} style={agentTone(agent.doing)} onClick={() => tried("go back", () => goBackEmbeddedBrowserPreview(slot))}>
          <ChevronLeft size={15} aria-hidden />
        </button>
        <button type="button" className="chat-stage-nav" aria-label="Forward" disabled={!url} data-agent={agentStep === "forward" || undefined} style={agentTone(agent.doing)} onClick={() => tried("go forward", () => goForwardEmbeddedBrowserPreview(slot))}>
          <ChevronRight size={15} aria-hidden />
        </button>
        {/* Always shown, beside Back and Forward, as in Canvas (mockups/browser-unified-bar.html, B + C2). */}
        <button
          type="button"
          className="chat-stage-nav"
          aria-label={busy ? "Loading" : "Reload"}
          title={stalled ? "The page did not finish loading. Load it again" : busy ? "Loading…" : "Reload"}
          data-busy={busy || undefined}
          data-agent={agentStep === "reload" || undefined}
          style={agentTone(agent.doing)}
          disabled={!url || busy}
          onClick={() => {
            setReloadTurns((n) => n + 1);
            reload();
          }}
        >
          <ReloadIcon size={15} turn={reloadTurns} />
        </button>
        {/* A field with a smooth border: the page's name, the full address on focus, and progress inside it (mockups/chat-preview-address.html, C). */}
        {finding ? (
          <BrowserFindField slot={slot} pageKey={here ?? url ?? null} focusTurn={findTurn} initialQuery={findSeed} onClose={() => setFinding(false)} />
        ) : (
        <div ref={addressBox} className="chat-stage-addr" data-editing={editing || !url || undefined}>
          {!editing && <BrowserAgentChip doing={agent.doing} />}
          {!editing && /^https:/i.test(here ?? url ?? "") && <Lock className="chat-stage-lock" size={11} aria-hidden />}
          {!editing && title && url && (
            // The page's name, with its address small beside it (#373). The input stays on top,
            // transparent, so a click or Tab still lands in the address.
            <span className="chat-stage-where" aria-hidden>
              <span className="chat-stage-where-title">{title}</span>
              <span className="chat-stage-where-host">{addressHint(here ?? url, root)}</span>
            </span>
          )}
          <input
            className="chat-stage-url"
            data-under={(!editing && title && url) || undefined}
            aria-label="Address"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={commands.length > 0}
            aria-controls={commands.length ? COMMAND_LIST_ID : undefined}
            aria-activedescendant={current ? commandOptionId(current) : undefined}
            spellCheck={false}
            placeholder="localhost:3000"
            title={here ?? url ?? undefined}
            value={editing ? typed : shownAddress(here ?? typed, root)}
            onFocus={(event) => {
              if (here) setTyped(here);
              setEditing(true);
              setPicked(0);
              // The full address, selected, as a browser's bar does.
              const input = event.currentTarget;
              requestAnimationFrame(() => input.select());
            }}
            onBlur={() => setEditing(false)}
            onChange={(event) => {
              setTyped(event.target.value);
              setPicked(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!commands.length) return;
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setPicked((Math.min(picked, commands.length - 1) + step + commands.length) % commands.length);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setTyped(here ?? url ?? "");
                event.currentTarget.blur();
              }
            }}
          />
          {commands.length > 0 && (
            <BrowserCommandList
              items={commands}
              selected={Math.min(picked, commands.length - 1)}
              onRun={runCommand}
              onHover={setPicked}
              shown={(at) => addressHint(at, root)}
              keyLabel={keyLabel}
              anchor={addressBox}
            />
          )}
          {/* Chips say only what is not normal; each click undoes it (mockups/lotus-browser-chrome.html, #373). */}
          {!editing && url && view.mode !== "auto" && (
            <button type="button" className="chat-stage-chip" title="Back to Auto" onClick={() => setView({ ...view, mode: "auto", rotated: false })}>
              <ViewModeIcon mode={view.mode} />
              {device?.label ?? view.mode}
              <X className="chat-stage-chip-x" size={10} aria-hidden />
            </button>
          )}
          {!editing && url && view.mode === "auto" && view.zoom !== 1 && (
            <button type="button" className="chat-stage-chip" title={`Back to 100% · ${keyLabel("⌘0")}`} onClick={() => setView({ ...view, zoom: 1 })}>
              {zoomLabel(view.zoom)}
              <X className="chat-stage-chip-x" size={10} aria-hidden />
            </button>
          )}
          {!editing && download && (
            download.phase === "finished" ? (
              <button type="button" className="chat-stage-chip chat-stage-download" title={`${download.name} is in Downloads · Show in Finder`} onClick={() => tried("show the download", () => showBrowserDownload(download.id))}>
                <Download size={12} aria-hidden />
                <span className="chat-stage-download-name">{download.name}</span> · <b>Show</b>
              </button>
            ) : download.phase === "started" ? (
              <span className="chat-stage-chip chat-stage-download" role="status" title="Saving to Downloads">
                <Download size={12} aria-hidden />
                <span className="chat-stage-download-name">{download.name}</span>
                <span className="chat-stage-download-bar" aria-hidden />
              </span>
            ) : (
              <button type="button" className="chat-stage-chip chat-stage-failed" title="The download stopped" onClick={() => setDownload(null)}>
                <CircleAlert size={12} aria-hidden />
                Couldn&apos;t download {download.name}
                <X className="chat-stage-chip-x" size={10} aria-hidden />
              </button>
            )
          )}
          {!editing && home && awayFromHome(here, home) && (
            <button type="button" className="chat-stage-chip" aria-label="Home" title={`Home · ${shownAddress(home, root)}`} onClick={() => go(home)}>
              <House size={12} aria-hidden />
            </button>
          )}
          {(busy || stalled) && <span className="chat-stage-progress" data-stalled={stalled || undefined} aria-hidden />}
        </div>
        )}
        {/* One red chip for what did not happen (#370); Retry does it again. */}
        {(failed || stalled || (url && error)) && (
          <button
            type="button"
            className="chat-stage-chip chat-stage-failed"
            aria-live="polite"
            title={failed ? `Could not ${failed.what}. Try again` : "The page did not load. Load it again"}
            onClick={() => {
              if (failed) failed.retry();
              else reload();
            }}
          >
            <CircleAlert size={12} aria-hidden />
            {failed ? `Couldn't ${failed.what}` : "Couldn't load"} · <b>Retry</b>
          </button>
        )}
        <button
          type="button"
          className="chat-stage-nav chat-stage-pick"
          aria-label={picking ? "Stop picking" : "Pick an element"}
          aria-pressed={picking}
          aria-keyshortcuts={ariaKeys("⌘⇧C")}
          title={picking ? "Picking · Esc to stop" : `Pick an element · ${keyLabel("⌘⇧C")}`}
          data-on={picking || undefined}
          disabled={!url}
          onClick={() => setPicking(!picking)}
        >
          <MousePointerClick size={14} aria-hidden />
        </button>
        {devPage && <ProblemsChip entries={logs.entries} page={logs.page} open={problemsOpen} onToggle={() => setProblemsOpen((on) => !on)} />}
        {reader && agent.enabled && <BrowserAgentEye agent={agent} reader={reader} ready={!waiting && !error} />}
        {barExtra}
        <button
          ref={moreButton}
          type="button"
          className="chat-stage-nav"
          aria-label="View and more"
          aria-expanded={tuning}
          title="Viewport, zoom and more"
          data-on={tuning || undefined}
          disabled={!url}
          onClick={() => {
            setFinding(false);
            setTuning((on) => !on);
          }}
        >
          <Ellipsis size={15} aria-hidden />
        </button>
        </>
        )}
      </form>
  );

  return (
    <section ref={findSlot} className="chat-stage" aria-label="Preview">
      {barTarget ? createPortal(bar, barTarget) : bar}
      {tuning && !stripInline && !dialog && <div className="chat-stage-tray">{strip}</div>}
      <BrowserAgentAskBar agent={agent} />
      <div ref={page} className="chat-stage-page" data-empty={!url || undefined} data-device={(url && device && !waiting && !error) || undefined}>
        {url && device && !waiting && !error && (
          <span className="chat-stage-device-cap" aria-live="polite">
            {device.label} · {device.deviceWidth} × {device.deviceHeight} · {Math.round(device.scale * 100)}%
          </span>
        )}
        {!url ? (
          <div className="chat-stage-empty">
            <p className="chat-stage-empty-title">Nothing open yet</p>
            {detected && (
              <button type="button" className="chat-stage-found" onClick={() => onNavigate(detected.url)}>
                <span className="chat-stage-found-url">{host(detected.url)}</span>
                {detected.command && <code className="chat-stage-found-cmd">{detected.command}</code>}
                <span className="chat-stage-open">Open</span>
              </button>
            )}
            <p className="chat-stage-empty-hint">{detected ? "or type an address above" : "Type an address above, like localhost:3000"}</p>
          </div>
        ) : waiting ? (
          <div className="chat-stage-empty" role="status">
            <p className="chat-stage-empty-title">Waiting for {host(url)}</p>
            <p className="chat-stage-empty-hint">Nothing answers there yet. The page opens as soon as the server starts.</p>
          </div>
        ) : error ? (
          <div className="chat-stage-empty">
            <p className="chat-stage-error">{error}</p>
            <button
              type="button"
              className="chat-stage-retry"
              onClick={reload}
            >
              Retry
            </button>
          </div>
        ) : (
          // Seen only while a popup hides the browser.
          frame ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise
            <img
              className="chat-stage-frame"
              src={frame}
              alt=""
              style={device ? { position: "absolute", left: device.x, top: device.y, width: device.width, height: device.height } : undefined}
            />
          ) : (
            !dialog && <p className="chat-stage-paused">{host(url)}</p>
          )
        )}
        {dialog && <BrowserDialogCard dialog={dialog} value={dialogText} onValue={setDialogText} onAnswer={answerDialog} />}
      </div>
      {problemsOpen && devPage && url && !waiting && !error && (
        <ProblemsPanel slot={slot} entries={logs.entries} page={logs.page} onAsk={onAsk} onClear={logs.clear} onClose={() => setProblemsOpen(false)} />
      )}
    </section>
  );
}

interface ChatStageProps extends Omit<BrowserSurfaceProps, "slot" | "pinned" | "barSlot" | "barExtra" | "shortcut" | "onOpenBeside"> {
  threadId: string;
}

/** Chat's Preview: one browser per chat, the last three kept loaded. */
export function ChatStage({ threadId, ...rest }: ChatStageProps) {
  // Ask agent: the problem waits as a quote in this chat's composer, as a Review note does.
  const ask = (text: string) => writeQuotes(threadId, [...readQuotes(threadId), { id: crypto.randomUUID(), text, at: Date.now() }]);
  return <BrowserSurface slot={threadId} reader={{ kind: "chat", id: threadId }} onAsk={ask} {...rest} />;
}

/** How often a covered Preview looks again for its popup having gone. */
const COVERED_POLL_MS = 250;

const COVERS = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog[open],[data-radix-popper-content-wrapper],[data-covers-browser]';

type Checkable = Element & { checkVisibility?: (options: Record<string, boolean>) => boolean };
/** Drawn for the user: not under opacity 0, visibility hidden or a content-visibility skip. */
function seen(node: Element): boolean {
  const check = (node as Checkable).checkVisibility;
  // Older engines: assume seen, so a popup is never drawn under the browser.
  if (!check) return true;
  return check.call(node, { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
}

/** Whether a Lotus popup overlaps `ref`; the native browser would draw over it. */
function useCovered(ref: RefObject<HTMLElement | null>): boolean {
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

/** A picked element, as a chip: in the composer with ×, and in a sent message without. */
export function PickChip({ pick, onRemove }: { pick: SentPick & { images?: Pick["images"] }; onRemove?: () => void }) {
  const image = pick.images?.[0]?.content;
  const Tag = onRemove ? "li" : "span";
  return (
    <Tag className="chat-pick" title={`${pick.url}\n${pick.selector}`}>
      <span className="chat-pick-thumb" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise */}
        {image ? <img src={image} alt="" /> : <MousePointerClick size={13} />}
      </span>
      <span className="chat-pick-text">
        <span className="chat-pick-label">
          <code>{pick.tag}</code>
          {pick.text && <span>{pick.text}</span>}
        </span>
        <span className="chat-pick-where">
          {pickPlace(pick)} · {pick.selector}
        </span>
      </span>
      {onRemove && (
        <button type="button" className="chat-pick-x" aria-label={`Remove ${pick.tag}${pick.text ? ` ${pick.text}` : ""}`} onClick={onRemove}>
          <X size={12} aria-hidden />
        </button>
      )}
    </Tag>
  );
}

function ViewModeIcon({ mode }: { mode: BrowserView["mode"] }) {
  const Icon = MODE_ICON[mode];
  return <Icon size={12} aria-hidden />;
}
