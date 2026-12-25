"use client";

// The tabs of every Lotus Browser, kept for the next time Lotus or its UI starts: addresses, names and
// how each page is shown. The pages load again when their tab is opened.

import { browserAt, browserPage, ownSlot, pageIdOf, type PageId } from "../domain/page-id";
import type { PreviewTabs } from "../domain/preview-tabs";
import { readView, type BrowserView } from "../domain/view";

const KEY = "lotus-browser-tabs-v1";
/** Past this the browsers known longest are forgotten: a chat that is gone never says so. */
const MOST = 200;

/** What the human set for a page: its size and zoom, and "Make this home". */
export interface PageLook {
  view: BrowserView | null;
  home: string | null;
}
interface KeptTab extends Partial<PageLook> {
  slot: string;
  page: PageId;
  url: string;
  title: string | null;
}
interface KeptBrowser {
  page: PageId;
  tabs: KeptTab[];
  on: string;
  next: number;
}

const isPage = (page: unknown): page is PageId => {
  const it = page as PageId | null;
  return typeof it === "object" && it !== null && ["chat", "code", "canvas"].includes(it.place) && typeof it.id === "string" && typeof it.agent === "boolean";
};
const isTab = (tab: unknown): tab is KeptTab => {
  const it = tab as KeptTab | null;
  return typeof it === "object" && it !== null && typeof it.slot === "string" && typeof it.url === "string" && isPage(it.page);
};

/** What was kept, by browser; `look` hears how each page was shown. A broken entry is left out, never an error. */
export function readKeptTabs(look: (slot: string, look: PageLook) => void): Map<string, PreviewTabs> {
  const all = new Map<string, PreviewTabs>();
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, KeptBrowser>;
    for (const [browser, it] of Object.entries(kept)) {
      const tabs = Array.isArray(it?.tabs) ? it.tabs.filter(isTab) : [];
      if (tabs.length === 0 || !isPage(it.page)) continue;
      browserAt(it.page);
      for (const { slot, page, view, home } of tabs) {
        ownSlot(slot, page);
        look(slot, { view: readView(view), home: typeof home === "string" ? home : null });
      }
      const on = tabs.some((tab) => tab.slot === it.on) ? it.on : tabs[0].slot;
      all.set(browser, { tabs: tabs.map(({ slot, url, title }) => ({ slot, url, title: typeof title === "string" ? title : null })), on, next: Number.isInteger(it.next) ? it.next : 2 });
    }
  } catch (reason) {
    console.warn("[Preview]", "read the tabs of last time", reason);
  }
  return all;
}

let last: string | null = null;
/** Keeps `browsers`; `pageAt` says where a tab's page is now, its name, and how it is shown (null: as every page). */
export function keepTabs(browsers: ReadonlyMap<string, PreviewTabs>, pageAt: (slot: string) => { url: string | null; title: string | null } & PageLook): void {
  const kept: Record<string, KeptBrowser> = {};
  for (const [browser, { tabs, on, next }] of browsers) {
    const page = browserPage(browser);
    if (!page) continue;
    const full = tabs.flatMap((tab) => {
      const now = pageAt(tab.slot);
      const url = now.url ?? tab.url;
      const whose = pageIdOf(tab.slot);
      return url && whose ? [{ slot: tab.slot, page: whose, url, title: now.title ?? tab.title ?? null, ...(now.view && { view: now.view }), ...(now.home && now.home !== url && { home: now.home }) }] : [];
    });
    if (full.length > 0) kept[browser] = { page, tabs: full, on, next };
  }
  const text = JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-MOST)));
  if (text === last) return;
  try {
    localStorage.setItem(KEY, text);
    last = text;
  } catch (reason) {
    console.warn("[Preview]", "keep the tabs", reason);
  }
}

export function forgetKeptTabsForTest(): void {
  last = null;
  localStorage.removeItem(KEY);
}
