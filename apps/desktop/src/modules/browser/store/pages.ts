"use client";

// Every Lotus Browser page, in Chat, in Code and on a Canvas: one record per slot, kept while Lotus runs. The
// bar, the tabs and the workspaces all read it here, so they cannot disagree about a page.
//
// Rust keeps the same pages through a reload of the UI, and the one budget of open ones
// (browser_pages.rs): it closes the one seen longest ago and says so.

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { closeEmbeddedBrowserPreview, holdBrowserPage, listBrowserPages, openBrowserDialogs, type BrowserDialog, type BrowserDownload, type BrowserPageRecord } from "@/lib/tauri/browser-preview";
import { knowSlot, ownSlot, slotKey } from "../domain/page-id";
import { DEFAULT_VIEW, type BrowserView } from "../domain/view";
import { onPageEvent, resetPageEventsForTest, slotOfLabel } from "../native/page-events";

export interface Page {
  /** The address its place last asked for. `here`, `title` and `file` are about this one. */
  asked: string | null;
  /** The address the native page was opened at; null while there is none, or it must load again. */
  opened: string | null;
  /** Where the page really is now: links and Back move it away from `asked`. */
  here: string | null;
  /** The page's own name; cleared when another page starts loading. */
  title: string | null;
  /** A file is served from localhost; the bar shows its `file://` address instead. */
  file: { served: string; address: string } | null;
  /** A page is on its way: a second Reload now would cancel it (WebKit -999), so it waits. */
  loading: boolean;
  /** It has been on its way for too long. */
  stalled: boolean;
  /** The last download in this page (#374); it stays until the next page loads. */
  download: BrowserDownload | null;
  /** The page's alert, confirm or prompt (#374): it waits until the human answers. */
  dialog: BrowserDialog | null;
  /** #372: the first page it opened, until "Make this home" moves it. */
  home: string | null;
  /** Viewport and zoom (#371), kept across hides like the page. */
  view: BrowserView;
}

const LEFT = { here: null, title: null, file: null, loading: false, stalled: false, download: null } satisfies Partial<Page>;
const NO_PAGE: Page = { asked: null, opened: null, ...LEFT, dialog: null, home: null, view: DEFAULT_VIEW };

const pages = new Map<string, Page>();
/** Slots on screen or in use now, and by how many: never closed to make room. */
const shown = new Map<string, number>();

let turn = 0;
const readers = new Set<() => void>();
/** For a store that is read together with this one (the tabs). */
export const tellPages = (): void => {
  turn++;
  readers.forEach((read) => read());
};
export const subscribePages = (read: () => void): (() => void) => {
  listen();
  readers.add(read);
  return () => void readers.delete(read);
};
export const pagesTurn = (): number => turn;

export const pageOf = (slot: string): Page => pages.get(slotKey(slot)) ?? NO_PAGE;
export function patchPage(slot: string, more: Partial<Page>): void {
  const was = pageOf(slot);
  if ((Object.keys(more) as (keyof Page)[]).every((key) => was[key] === more[key])) return;
  pages.set(slotKey(slot), { ...was, ...more });
  tellPages();
}

/** How a page was shown last time. Said while the tabs are read, before anything draws the page, so nobody is told. */
export function restoreLook(slot: string, { view, home }: { view: BrowserView | null; home: string | null }): void {
  const was = pageOf(slot);
  pages.set(slotKey(slot), { ...was, view: view ?? was.view, home: home ?? was.home });
}

/** The page at `slot`, for a place that wants it at `url`: what is known of an earlier address does not count. */
export function usePage(slot: string, url: string | null): Page {
  const page = useSyncExternalStore(subscribePages, useCallback(() => pageOf(slot), [slot]), () => NO_PAGE);
  return page.asked === url ? page : { ...page, ...LEFT };
}

/** A page's own address: a file's `file://` one, not where Lotus serves it. */
export const placeOf = ({ here, file }: Page): string | null => (file && file.served === here ? file.address : here);

// ── What its place does ────────────────────────────────────────────────────

/** Its place wants `url` there now. */
export function askPage(slot: string, url: string | null): void {
  if (pageOf(slot).asked !== url) patchPage(slot, { ...LEFT, asked: url });
}
/** Its native page is at `url` now. */
export function pageOpened(slot: string, url: string): void {
  patchPage(slot, { opened: url, home: pageOf(slot).home ?? url });
}
export function pageFailed(slot: string): void {
  patchPage(slot, { opened: null, loading: false });
}

/** It has a native page, at this address or at the last one. */
export const isLivePage = (slot: string): boolean => pageOf(slot).opened !== null;

/** `slot` is on screen, or an agent works in it; each `true` is ended by one `false`. */
export function markPageShown(slot: string, on: boolean): void {
  const key = slotKey(slot);
  const now = (shown.get(key) ?? 0) + (on ? 1 : -1);
  if (now > 0) shown.set(key, now);
  else shown.delete(key);
  if (on ? now === 1 : now === 0) quietly(holdBrowserPage(slot, on));
}

/** Its page is closed, but its place stays and opens it again where it was: `at`. */
function sleep(slot: string, at: string | null): void {
  // `asked` goes, so the next time it is shown starts clean; until then a tab still has its name.
  // Its question went with it.
  patchPage(slot, { opened: null, asked: null, dialog: null });
  if (at) moved(slot, at, "closed");
}

/** Closed for good: its tab, its pane or its workspace closed. */
export function closePage(slot: string): Promise<unknown> {
  shown.delete(slotKey(slot));
  if (pages.delete(slotKey(slot))) tellPages();
  return closeEmbeddedBrowserPreview(slot);
}

/** Closes the page of every slot that `keep` rejects; one that comes back opens where it was. */
export function prunePages(keep: (slot: string) => boolean): void {
  for (const [slot, page] of [...pages]) {
    if (page.home === null || keep(slot)) continue;
    sleep(slot, placeOf(page));
    patchPage(slot, { home: null, view: DEFAULT_VIEW });
    quietly(closeEmbeddedBrowserPreview(slot));
  }
}

// ── Moved by Lotus, not by its place ───────────────────────────────────────

type Moved = (slot: string, url: string, why: "agent" | "closed") => void;
const movers = new Set<Moved>();
const moved: Moved = (slot, url, why) => movers.forEach((tell) => tell(slot, url, why));
/**
 * Runs `tell` when a page is at another address than its place asked for: an agent opened one there
 * while no bar was on screen, or it closed to save memory. The place keeps the address, for next time.
 */
export function onPageMoved(tell: Moved): () => void {
  listen();
  movers.add(tell);
  return () => void movers.delete(tell);
}

// ── What the pages say ─────────────────────────────────────────────────────

let listening = false;
/** Once, for as long as the app runs, as the pages are. */
function listen(): void {
  if (listening) return;
  listening = true;
  onPageEvent("load", null, ({ phase, url, file }, slot) => {
    const was = pageOf(slot);
    const begins = phase === "started";
    patchPage(slot, {
      file: url && file ? { served: url, address: file } : null,
      ...(url && /^(https?|file):/i.test(url) ? { here: url } : {}),
      // A new document: the last page's name no longer fits. A same-page link keeps it.
      ...(begins && url && url !== was.here ? { title: null } : {}),
      loading: begins,
      stalled: false,
      // A download never commits a page, so a page that starts is the next one.
      ...(begins && was.download?.phase !== "started" ? { download: null } : {}),
    });
  });
  onPageEvent("title", null, ({ title }, slot) => patchPage(slot, { title }));
  onPageEvent("download", null, (download, slot) => patchPage(slot, { download }));
  const { ready } = onPageEvent("dialog", null, (note, slot) => {
    if (note.phase === "open") patchPage(slot, { dialog: note });
    else if (pageOf(slot).dialog?.id === note.id) patchPage(slot, { dialog: null });
  });
  // A question from before the UI loaded: the page still waits. A newer one from the event wins.
  void ready.then(openBrowserDialogs).then(
    (open) => open.forEach((dialog) => pageOf(slotOfLabel(dialog.label)).dialog ?? patchPage(slotOfLabel(dialog.label), { dialog })),
    () => {},
  );
  onPageEvent("agentPage", null, ({ url }, slot) => {
    const { here, home } = pageOf(slot);
    // Its first load events may be here already.
    patchPage(slot, { ...(here === url ? {} : LEFT), asked: url, opened: url, home: home ?? url });
    moved(slot, url, "agent");
  });
  onPageEvent("closed", null, ({ url }, slot) => sleep(slot, url));
  onPageEvent("made", null, ({ page }, slot) => void knowSlot(slot, page));
}

// ── After a reload of the UI ───────────────────────────────────────────────

let found: Promise<BrowserPageRecord[]> | null = null;
let ready = false;
/** The pages Rust kept while the UI loaded again; none when Lotus just started. */
export function pagesFound(): Promise<BrowserPageRecord[]> {
  listen();
  found ??= Promise.resolve()
    .then(listBrowserPages)
    .catch((reason: unknown) => {
      console.warn("[Preview]", "pages of the last UI", reason);
      return [];
    })
    .then((all) => {
      all.forEach(takeBack);
      ready = true;
      tellPages();
      return all;
    });
  return found;
}
function takeBack({ slot, page, asked, here, file, title, open }: BrowserPageRecord): void {
  if (page) ownSlot(slot, page);
  if (asked === null || pageOf(slot).opened !== null) return;
  // A page closed for memory has only its address and its name.
  patchPage(slot, { opened: open ? asked : null, asked: open ? asked : null, home: pageOf(slot).home ?? asked, title, here, file: here && file ? { served: here, address: file } : null });
}
/** True once it is known which pages are open: before that a bar would load its own again. */
export function usePagesReady(): boolean {
  useEffect(() => void pagesFound(), []);
  return useSyncExternalStore(subscribePages, () => ready, () => false);
}

function quietly(action: Promise<unknown>): void {
  action.catch((reason: unknown) => console.warn("[Preview]", reason));
}

export function resetPagesForTest(): void {
  resetPageEventsForTest();
  pages.clear();
  shown.clear();
  listening = false;
  found = null;
  ready = false;
  tellPages();
}
