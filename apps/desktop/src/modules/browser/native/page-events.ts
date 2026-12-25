"use client";

// What the native browsers say, heard once for the whole app. Each event has one Tauri listener,
// started with its first reader and kept while Lotus runs, as the pages are. A reader names the
// browser it is about, so no component listens to, and filters, the events of all the others.

import { useEffect, useRef } from "react";

import {
  listenBrowserAgentAsk,
  listenBrowserAgentAskDone,
  listenBrowserAgentNavigate,
  listenBrowserAgentOpen,
  listenBrowserAgentPage,
  listenBrowserAgentStatus,
  listenBrowserAgentTabs,
  listenBrowserAgentView,
  listenBrowserDesign,
  listenBrowserDialog,
  listenBrowserDownload,
  listenBrowserPageClosed,
  listenBrowserPageMade,
  listenBrowserPreviewFindKey,
  listenBrowserPreviewLoad,
  listenBrowserPreviewTitle,
  listenBrowserPreviewZoomKey,
  listenBrowserReadGrant,
  listenBrowserReading,
  type BrowserAgentAsk,
  type BrowserAgentOpenRequest,
  type BrowserAgentStatus,
  type BrowserAgentTabsRequest,
  type BrowserAgentViewRequest,
  type BrowserDesignMessage,
  type BrowserDialogNote,
  type BrowserDownload,
  type BrowserPageId,
} from "@/lib/tauri/browser-preview";
import { slotKey } from "../domain/page-id";

interface PageEvents {
  /** A page started or finished loading; a failure never arrives. */
  load: { phase: "started" | "finished"; url?: string; file?: string | null };
  title: { title: string };
  download: BrowserDownload;
  dialog: BrowserDialogNote;
  design: BrowserDesignMessage;
  /** ⌘F and ⌘+ / ⌘− / ⌘0 pressed inside the page. */
  findKey: object;
  zoomKey: { step: 1 | -1 | 0 };
  agentAsk: BrowserAgentAsk;
  agentAskDone: { id: string };
  /** The agent goes somewhere, as if typed in the bar on screen. */
  agentNavigate: { url: string };
  /** Lotus loaded a page for an agent itself: no bar is on screen for it. */
  agentPage: { url: string };
  /** Closed to save memory; `url` is where it was. */
  closed: { url: string | null };
  /** Lotus made this browser itself: whose it is. */
  made: { page: BrowserPageId };
  agentStatus: BrowserAgentStatus;
  agentView: BrowserAgentViewRequest;
  /** About all tabs of a browser, so of no slot. */
  agentTabs: BrowserAgentTabsRequest;
  readGrant: object;
  reading: { active: boolean };
}
type Name = keyof PageEvents;
type Hear<K extends Name> = (event: PageEvents[K], slot: string) => void;

const labelled = <E extends { label: string }>(listen: (on: (event: E) => void) => Promise<unknown>) => (say: (label: string, event: E) => void) => listen((event) => say(event.label, event));
const sources: { [K in Name]: (say: (label: string, event: PageEvents[K]) => void) => Promise<unknown> } = {
  load: (say) => labelled(listenBrowserPreviewLoad)(say),
  title: (say) => listenBrowserPreviewTitle((label, title) => say(label, { title })),
  download: (say) => labelled(listenBrowserDownload)(say),
  dialog: (say) => labelled(listenBrowserDialog)(say),
  design: (say) => labelled(listenBrowserDesign)(say),
  findKey: (say) => listenBrowserPreviewFindKey((label) => say(label, {})),
  zoomKey: (say) => listenBrowserPreviewZoomKey((label, step) => say(label, { step })),
  agentAsk: (say) => labelled(listenBrowserAgentAsk)(say),
  agentAskDone: (say) => labelled(listenBrowserAgentAskDone)(say),
  agentNavigate: (say) => labelled(listenBrowserAgentNavigate)(say),
  agentPage: (say) => listenBrowserAgentPage((page) => say(`--${page.slot}`, page)),
  closed: (say) => labelled(listenBrowserPageClosed)(say),
  made: (say) => labelled(listenBrowserPageMade)(say),
  agentStatus: (say) => labelled(listenBrowserAgentStatus)(say),
  agentView: (say) => labelled(listenBrowserAgentView)(say),
  agentTabs: (say) => listenBrowserAgentTabs((request) => say("--", request)),
  readGrant: (say) => labelled(listenBrowserReadGrant)(say),
  reading: (say) => labelled(listenBrowserReading)(say),
};

export const slotOfLabel = (label: string): string => label.slice(label.indexOf("--") + 2);

const readers = new Map<Name, Set<{ slot: string | null; hear: Hear<Name> }>>();
const started = new Map<Name, Promise<unknown>>();

/** Hears `name` of the browser at `slot`, or of every browser with null. `ready` once events arrive. */
export function onPageEvent<K extends Name>(name: K, slot: string | null, hear: Hear<K>): { off: () => void; ready: Promise<unknown> } {
  const all = readers.get(name) ?? new Set();
  readers.set(name, all);
  const reader = { slot: slot === null ? null : slotKey(slot), hear: hear as Hear<Name> };
  all.add(reader);
  let ready = started.get(name);
  if (!ready) {
    ready = sources[name]((label, event) => {
      const from = slotOfLabel(label);
      for (const it of [...(readers.get(name) ?? [])]) if (it.slot === null || it.slot === from) it.hear(event, from);
    }).catch((reason: unknown) => {
      console.warn("[Preview]", "listen", name, reason);
      started.delete(name);
    });
    started.set(name, ready);
  }
  return { off: () => void all.delete(reader), ready };
}

/** `hear` is always the newest one; `on` false hears nothing. */
export function usePageEvent<K extends Name>(name: K, slot: string, hear: Hear<K>, on = true): void {
  const latest = useRef(hear);
  useEffect(() => {
    latest.current = hear;
  });
  useEffect(() => (on ? onPageEvent(name, slot, (event, from) => latest.current(event, from)).off : undefined), [name, slot, on]);
}

const openers = new Set<(request: BrowserAgentOpenRequest) => void>();
let opening = false;
/** Runs `onOpen` when an agent wants its browser and none is on screen. */
export function useAgentOpen(onOpen: (request: BrowserAgentOpenRequest) => void): void {
  const latest = useRef(onOpen);
  useEffect(() => {
    latest.current = onOpen;
  });
  useEffect(() => {
    const open = (request: BrowserAgentOpenRequest) => latest.current(request);
    openers.add(open);
    if (!opening) {
      opening = true;
      listenBrowserAgentOpen((request) => [...openers].forEach((it) => it(request))).catch(() => void (opening = false));
    }
    return () => void openers.delete(open);
  }, []);
}

export function resetPageEventsForTest(): void {
  readers.clear();
  started.clear();
  openers.clear();
  opening = false;
}
