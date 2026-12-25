"use client";

// Which tabs each Lotus Browser has, in Chat, in Code or on a Canvas, and what agents do in them. Kept while
// Lotus runs, also for browsers that are not on screen, and for the next start (`kept-tabs.ts`). What a
// page says of itself is in `pages.ts`. A browser goes by the slot of its first tab.

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { answerBrowserAgent, bindBrowserAgent, getBrowserAgentState, pauseBrowserAgent } from "@/lib/tauri/browser-preview";
import { agentSlot, agentTabSlot, browserOfSlot, browserPage, chatOfSlot, isAgentSlot, isChatSlot, ownSlot } from "../domain/page-id";
import { addTab, addressName, agentIn, closeTab, firstTabs, goTo, openIn, reopen, select, tabsAgain, untouched, type ClosedTab, type PreviewTabs } from "../domain/preview-tabs";
import { isDefaultView } from "../domain/view";
import { onPageEvent } from "../native/page-events";
import type { BrowserPageRecord } from "@/lib/tauri/browser-preview";
import { hideSteps } from "./agent-steps-store";
import { forgetKeptTabsForTest, keepTabs, readKeptTabs } from "./kept-tabs";
import { askPage, closePage, markPageShown, onPageMoved, pageOf, pagesFound, pagesTurn, placeOf, prunePages, resetPagesForTest, restoreLook, subscribePages, tellPages } from "./pages";

/** What agents do in one tab. */
interface AgentUse {
  asks: readonly string[];
  /** It did something there since this work began. */
  used: boolean;
  /** The human took the page over. */
  taken: boolean;
  /** A step runs there now, or did a moment ago. */
  doing: boolean;
  /** The agent that was there last, as it calls itself. */
  who: string | null;
}
const NO_USE: AgentUse = { asks: [], used: false, taken: false, doing: false, who: null };

/** Tabs an agent closed: the human can have them back, until they go on with another one. */
export interface AgentClosed {
  who: string;
  tabs: readonly ClosedTab[];
  /** What was on screen. */
  on: string;
}

/** The human moved a page here: they can move it back, until they go on with another one. */
export interface MovedIn {
  slot: string;
  /** The browser it came from, and where it was in the row. */
  from: string;
  at: number;
}

const browsers = new Map<string, PreviewTabs>();
const uses = new Map<string, AgentUse>();
const closedBy = new Map<string, AgentClosed>();
const movedIn = new Map<string, MovedIn>();
/** The human goes on in `browser`: what they could undo there is no longer missed. */
const goesOn = (browser: string) => void [closedBy, movedIn].forEach((it) => it.delete(browser));
const subscribe = (read: () => void) => {
  listen();
  return subscribePages(read);
};

let restored = false;
export function tabsOf(browser: string): PreviewTabs {
  if (!restored && typeof window !== "undefined") {
    restored = true;
    for (const [slot, tabs] of readKeptTabs(restoreLook)) if (!browsers.has(slot)) browsers.set(slot, tabs);
  }
  const known = browsers.get(browser);
  if (known) return known;
  const first = firstTabs(browser);
  browsers.set(browser, first);
  return first;
}
function change(browser: string, next: (all: PreviewTabs) => PreviewTabs): void {
  const was = tabsOf(browser);
  const now = next(was);
  if (now === was) return;
  // What an agent did lies over the page on screen: another tab is asked to be seen itself.
  if (now.on !== was.on) hideSteps(was.on);
  browsers.set(browser, now);
  tellPages();
}
const noteUse = (slot: string, more: (was: AgentUse) => Partial<AgentUse>) => {
  const was = uses.get(slot) ?? NO_USE;
  uses.set(slot, { ...was, ...more(was) });
  tellPages();
};
const hasTab = (all: PreviewTabs, slot: string) => all.tabs.some((tab) => tab.slot === slot);

/** Every step says when it ends; a mark that goes with each of them would only blink. */
const REST_MS = 1200;
const rests = new Map<string, ReturnType<typeof setTimeout>>();
function works(slot: string, active: boolean, who?: string): void {
  clearTimeout(rests.get(slot));
  if (active) noteUse(slot, (was) => ({ used: true, doing: true, who: who ?? was.who }));
  else rests.set(slot, setTimeout(() => uses.has(slot) && noteUse(slot, () => ({ doing: false })), REST_MS));
}

const KEEP_MS = 400;
let keeping: ReturnType<typeof setTimeout> | undefined;
const keepNow = () => {
  clearTimeout(keeping);
  keeping = undefined;
  keepTabs(browsers, (slot) => {
    const page = pageOf(slot);
    return { url: placeOf(page), title: page.title, view: isDefaultView(page.view) ? null : page.view, home: page.home };
  });
};

let listening = false;
/** Once, for as long as the app runs, as the pages are. */
function listen(): void {
  if (listening) return;
  listening = true;
  onPageEvent("agentStatus", null, ({ active, agent }, slot) => works(slot, active, agent));
  onPageEvent("reading", null, ({ active }, slot) => works(slot, active));
  onPageEvent("agentAsk", null, ({ id, agent }, slot) => {
    if (isAgentSlot(slot)) change(browserOfSlot(slot), (all) => (hasTab(all, slot) ? all : agentIn(all, browserOfSlot(slot), null)));
    noteUse(slot, (was) => ({ asks: [...was.asks, id], used: true, who: agent }));
  });
  onPageEvent("agentAskDone", null, ({ id }, slot) => {
    if (uses.has(slot)) noteUse(slot, (was) => ({ asks: was.asks.filter((it) => it !== id) }));
  });
  onPageMoved((slot, url, why) => {
    if (why === "agent") agentPage(slot, url);
    // Closed to save memory: its tab stays, and opens again where the page was.
    else change(browserOfSlot(slot), (all) => (hasTab(all, slot) ? goTo(all, slot, url) : all));
  });
  // Nothing is kept before what was kept last time is read.
  void pagesFound().then(tabsBack).then(() => {
    subscribePages(() => (keeping ??= setTimeout(keepNow, KEEP_MS)));
    window.addEventListener("pagehide", keepNow);
  });
}
/** The UI loaded again: each browser has the tabs it had. */
function tabsBack(found: readonly BrowserPageRecord[]): void {
  const of = new Map<string, Parameters<typeof tabsAgain>[0][number][]>();
  for (const { slot, page, asked, shown } of found) {
    if (!page || asked === null) continue;
    const browser = browserOfSlot(slot);
    of.set(browser, [...(of.get(browser) ?? []), { slot, url: asked, shown }]);
  }
  for (const [browser, tabs] of of) change(browser, (all) => tabsAgain(tabs, all));
}

// ── What the human does ────────────────────────────────────────────────────
export function openAddress(browser: string, url: string): void {
  goesOn(browser);
  change(browser, (all) => {
    const next = openIn(all, browser, url);
    askPage(next.on, url);
    return next;
  });
}
/** The address a Code pane kept, for a browser with nothing open yet. */
export function startAt(browser: string, url: string | null): void {
  const all = tabsOf(browser);
  if (url && untouched(all)) browsers.set(browser, goTo(all, all.on, url));
}
export const navigateTab = (slot: string, url: string) =>
  change(browserOfSlot(slot), (all) => {
    askPage(slot, url);
    return goTo(all, slot, url);
  });
export function selectTab(slot: string): void {
  // They went on: the tabs an agent closed are no longer missed.
  if (tabsOf(browserOfSlot(slot)).on !== slot) goesOn(browserOfSlot(slot));
  change(browserOfSlot(slot), (all) => select(all, slot));
}
export function newTab(browser: string): void {
  goesOn(browser);
  change(browser, (all) => addTab(all, browser));
}

/** Shows the tab something in the chat is about; with `url`, also when it was closed since, or moved out of `home`. */
export function revealTab(slot: string, url?: string, home?: string): void {
  if (home && browserOfSlot(slot) !== home) return url ? openAddress(home, url) : undefined;
  change(browserOfSlot(slot), (all) => select(url && !hasTab(all, slot) ? goTo(all, slot, url) : all, slot));
}

/** Its page ends too. The agent hears that at its next step there; its other work goes on. */
export function closePreviewTab(slot: string): void {
  const browser = browserOfSlot(slot);
  const empty = tabsOf(browser).tabs.some((tab) => tab.slot === slot && tab.url === null);
  if (uses.has(slot)) {
    void deny(slot);
    if (isAgentSlot(slot)) void pauseBrowserAgent(slot, false).catch(() => {});
    clearTimeout(rests.get(slot));
    uses.delete(slot);
  }
  movedIn.delete(browser);
  change(browser, (all) => closeTab(all, browser, slot));
  // Nothing was open there, so the agent has lost nothing either.
  if (!empty) closePage(slot).catch((reason: unknown) => console.warn("[Preview]", "close a tab", reason));
}

const HAND_OVER_MS = 5000;
/** Takes the tab from `from` to `to`, `at` a place in the row. Its page stays as it is, form input included. */
function carry(slot: string, from: string, to: string, at: number): boolean {
  const tab = tabsOf(from).tabs.find((it) => it.slot === slot);
  const page = browserPage(to);
  if (!tab || !page || from === to || isAgentSlot(slot)) return false;
  ownSlot(slot, page);
  // Rust hears it first: from here on the old place's agent has it no more.
  bindBrowserAgent(slot, null, undefined, false, page).catch((reason: unknown) => console.warn("[Preview]", "move a page", reason));
  clearTimeout(rests.get(slot));
  uses.delete(slot);
  // Between its two places nobody shows it: it is not the one to close to save memory.
  markPageShown(slot, true);
  setTimeout(() => markPageShown(slot, false), HAND_OVER_MS);
  change(from, (all) => closeTab(all, from, slot));
  change(to, (all) => reopen(all, [{ tab, at }], slot));
  return true;
}
/** The human's page goes to browser `to`, and is on screen there. */
export function moveTab(slot: string, to: string): boolean {
  const from = browserOfSlot(slot);
  const at = tabsOf(from).tabs.findIndex((tab) => tab.slot === slot);
  if (!carry(slot, from, to, tabsOf(to).tabs.length)) return false;
  [from, to].forEach(goesOn);
  movedIn.set(to, { slot, from, at });
  tellPages();
  return true;
}
/** The page that came to `browser` last goes back where it was. */
export function moveBack(browser: string): MovedIn | null {
  const last = movedIn.get(browser);
  movedIn.delete(browser);
  return last && carry(last.slot, browser, last.from, last.at) ? last : null;
}
/** Browsers that are gone: no page can go back there. */
const forgetFrom = (gone: (browser: string) => boolean) => movedIn.forEach(({ from }, browser) => gone(from) && movedIn.delete(browser));

/** A Code Browser pane or a Canvas browser closed: all its pages end. */
export function closeBrowser(browser: string): void {
  const all = tabsOf(browser);
  browsers.delete(browser);
  goesOn(browser);
  forgetFrom((from) => from === browser);
  for (const { slot } of all.tabs) {
    uses.delete(slot);
    closePage(slot).catch(() => {});
  }
  tellPages();
}

/**
 * Closes the pages of every chat no longer in `chatIds` (deleted, or archived): a hidden page still
 * holds its memory, and would wait for newer ones to push it out. A Code pane and a Canvas close their own.
 */
export function pruneChatPages(chatIds: readonly string[]): void {
  const known = new Set(chatIds);
  forgetFrom((from) => browserPage(from)?.place === "chat" && !known.has(from));
  // After the pages of the last UI are known: one of them may be of a chat that is gone.
  void pagesFound().then(() => prunePages((slot) => !isChatSlot(slot) || known.has(chatOfSlot(slot))));
}

// ── What an agent does ─────────────────────────────────────────────────────

/** Lotus loaded a page for an agent itself. */
export function agentPage(slot: string, url: string): void {
  const browser = browserOfSlot(slot);
  // Its own tab may not be there yet; `by` is in the slot's record.
  if (!isAgentSlot(slot) || hasTab(tabsOf(browser), slot)) navigateTab(slot, url);
  else change(browser, (all) => ownTab(all, browser, slot, url));
  if (isAgentSlot(slot)) noteUse(slot, () => ({ used: true }));
}
function ownTab(all: PreviewTabs, browser: string, slot: string, url: string | null): PreviewTabs {
  const next = untouched(all) ? { ...all, tabs: [], on: slot } : all;
  return hasTab(all, slot) ? (url === null ? all : goTo(all, slot, url)) : { ...next, tabs: [...next.tabs, { slot, url }] };
}
/** The agent's own tab in `browser`, made when it has none; `by` is its pane in Code. */
export function agentTab(browser: string, by: string | null): string {
  change(browser, (all) => agentIn(all, browser, null, by));
  return agentTabSlot(browser, by);
}
/** An agent opens a tab for the human. */
export function agentNewTab(browser: string, show: boolean, who: string): string {
  const before = tabsOf(browser);
  if (untouched(before)) {
    noteUse(before.on, () => ({ who }));
    return before.on;
  }
  change(browser, (all) => addTab(all, browser, show));
  const slot = tabsOf(browser).tabs.at(-1)!.slot;
  noteUse(slot, () => ({ who }));
  return slot;
}
/** An agent closes tabs. The human's come back with Undo; `own` is the agent's own tab, which it knows about. */
export function agentClose(browser: string, slots: readonly string[], who: string, own: string | null): number {
  const { tabs, on } = tabsOf(browser);
  const gone = tabs.flatMap((tab, at) => (slots.includes(tab.slot) ? [{ tab, at }] : []));
  const missed = gone.flatMap(({ tab, at }) => {
    const page = pageOf(tab.slot);
    const url = placeOf(page) ?? tab.url;
    return url && tab.slot !== own ? [{ tab: { slot: tab.slot, url, title: page.title ?? tab.title ?? null }, at }] : [];
  });
  gone.forEach(({ tab }) => closePreviewTab(tab.slot));
  if (missed.length > 0) closedBy.set(browser, { who, tabs: missed, on });
  tellPages();
  return gone.length;
}
export function undoClose(browser: string): void {
  const closed = closedBy.get(browser);
  if (!closed) return;
  closedBy.delete(browser);
  change(browser, (all) => reopen(all, closed.tabs, closed.on));
}

const deny = (slot: string) => Promise.all((uses.get(slot)?.asks ?? []).map((id) => answerBrowserAgent(id, "deny").catch(() => false)));

/** The human does a step in the agent's page: it waits, and hears why. */
export async function takeOver(slot: string): Promise<void> {
  // Paused first: its open question then ends as "they took over", not as a no.
  await pauseBrowserAgent(slot, true);
  noteUse(slot, () => ({ taken: true }));
  await deny(slot);
}
export async function handBack(slot: string): Promise<void> {
  await pauseBrowserAgent(slot, false);
  noteUse(slot, () => ({ taken: false }));
}

// ── Reading it ─────────────────────────────────────────────────────────────
export const usePreviewTabs = (browser: string): PreviewTabs => useSyncExternalStore(subscribe, () => tabsOf(browser), () => tabsOf(browser));
export const useAgentClosed = (browser: string): AgentClosed | null => useSyncExternalStore(subscribe, () => closedBy.get(browser) ?? null, () => null);
export const useMovedIn = (browser: string): MovedIn | null => useSyncExternalStore(subscribe, () => movedIn.get(browser) ?? null, () => null);

/** `idle`: it is done there. `taken`: the human has the page now. */
export type AgentTabState = "work" | "need" | "idle" | "taken";
/** An agent as the tabs show it: its name, and whether it works on something now. */
export interface TabAgent {
  name: string;
  working: boolean;
}
export type AgentOf = (slot: string, who: string | null) => TabAgent;

export interface TabView {
  slot: string;
  title: string;
  url: string | null;
  /** The agent whose tab it is, or that works in it now; null: only the human's. */
  agent: { name: string; state: AgentTabState } | null;
  /** Its page was closed to save memory, or Lotus started and it was not opened yet. */
  asleep: boolean;
}

function stateOf(slot: string, working: boolean): AgentTabState | null {
  const now = uses.get(slot) ?? NO_USE;
  if (now.taken) return "taken";
  if (now.asks.length > 0 || (isAgentSlot(slot) && pageOf(slot).dialog)) return "need";
  if (isAgentSlot(slot)) return now.used && (working || now.doing) ? "work" : "idle";
  return now.doing ? "work" : null;
}
const titleOf = (slot: string, asked: string | null, kept?: string | null) => {
  const page = pageOf(slot);
  return page.title || kept || addressName(placeOf(page) ?? asked);
};

export function useTabViews(browser: string, agentOf: AgentOf): { views: TabView[]; on: string } {
  const { tabs, on } = usePreviewTabs(browser);
  useSyncExternalStore(subscribe, pagesTurn, () => 0);
  return {
    on,
    views: tabs.map(({ slot, url, title }) => {
      const page = pageOf(slot);
      const { name, working } = agentOf(slot, uses.get(slot)?.who ?? null);
      const state = stateOf(slot, working);
      return { slot, url: placeOf(page) ?? url, title: titleOf(slot, url, title), agent: state && { name, state }, asleep: slot !== on && url !== null && !page.opened };
    }),
  };
}

/** What an agent does in its own tab `slot`; null while it has none. */
export function useAgentTabState(slot: string | null, working: boolean): AgentTabState | null {
  return useSyncExternalStore(subscribe, () => (slot && hasTab(tabsOf(browserOfSlot(slot)), slot) ? stateOf(slot, working) : null), () => null);
}

/** Keeps an agent's own tab right while its browser is there. `seen`: the human looks at that tab. */
export function useAgentTab(slot: string | null, working: boolean, seen: boolean): AgentTabState | null {
  const state = useAgentTabState(slot, working);
  const there = state !== null;
  useEffect(() => {
    if (!slot || working) return;
    // It asked to open a site and that came to nothing.
    if (tabsOf(browserOfSlot(slot)).tabs.some((tab) => tab.slot === slot && tab.url === null) && !uses.get(slot)?.asks.length) closePreviewTab(slot);
    if (uses.get(slot)?.used) noteUse(slot, () => ({ used: false }));
  }, [slot, working]);
  // After a reload of the window Lotus still knows that the human has the page.
  useEffect(() => {
    if (!slot || !there) return;
    let live = true;
    getBrowserAgentState(slot).then((now) => live && now && now.paused !== (uses.get(slot)?.taken ?? false) && noteUse(slot, () => ({ taken: now.paused })), () => {});
    return () => {
      live = false;
    };
  }, [slot, there]);
  // Its page is not the one closed to make room while it works there.
  const hold = slot !== null && !seen && (state === "work" || state === "need");
  useEffect(() => {
    if (!hold || !slot) return;
    markPageShown(slot, true);
    return () => markPageShown(slot, false);
  }, [hold, slot]);
  return state;
}

/** The name of the agent's page, for the line in the chat. */
export function useAgentTabTitle(chat: string): string {
  const read = useCallback(() => {
    const slot = agentSlot(chat);
    const tab = tabsOf(chat).tabs.find((it) => it.slot === slot);
    return titleOf(slot, tab?.url ?? null, tab?.title);
  }, [chat]);
  return useSyncExternalStore(subscribe, read, read);
}

export function resetPreviewTabsForTest(): void {
  browsers.clear();
  uses.clear();
  closedBy.clear();
  movedIn.clear();
  rests.forEach(clearTimeout);
  rests.clear();
  clearTimeout(keeping);
  keeping = undefined;
  restored = listening = false;
  forgetKeptTabsForTest();
  resetPagesForTest();
}
