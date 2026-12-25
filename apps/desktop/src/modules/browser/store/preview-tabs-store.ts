"use client";

// Which pages each chat's Preview has, and what the agent does in its own tab. Kept while Lotus runs,
// also for the chats that are not on screen. What a page says of itself is in `pages.ts`.

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { answerBrowserAgent, getBrowserAgentState, pauseBrowserAgent } from "@/lib/tauri/browser-preview";
import { agentSlot, chatOfSlot, isAgentSlot, isCodeSlot } from "../domain/page-id";
import { addTab, addressName, agentIn, closeTab, firstTabs, goTo, openIn, select, tabsAgain, untouched, type PreviewTabs } from "../domain/preview-tabs";
import { onPageEvent } from "../native/page-events";
import type { BrowserPageRecord } from "@/lib/tauri/browser-preview";
import { hideSteps } from "./agent-steps-store";
import { askPage, closePage, markPageShown, onPageMoved, pageOf, pagesFound, pagesTurn, placeOf, prunePages, resetPagesForTest, subscribePages, tellPages } from "./pages";

interface AgentUse {
  asks: readonly string[];
  /** It did something there since this work began. */
  used: boolean;
  /** The human took the page over. */
  taken: boolean;
}

const NO_USE: AgentUse = { asks: [], used: false, taken: false };
const chats = new Map<string, PreviewTabs>();
const uses = new Map<string, AgentUse>();
const subscribe = (read: () => void) => {
  listen();
  return subscribePages(read);
};

export function tabsOf(chat: string): PreviewTabs {
  const known = chats.get(chat);
  if (known) return known;
  const first = firstTabs(chat);
  chats.set(chat, first);
  return first;
}
function change(chat: string, next: (all: PreviewTabs) => PreviewTabs): void {
  const was = tabsOf(chat);
  const now = next(was);
  if (now === was) return;
  // What an agent did lies over the page on screen: another tab is asked to be seen itself.
  if (now.on !== was.on) hideSteps(chat);
  chats.set(chat, now);
  tellPages();
}
const noteUse = (chat: string, more: (was: AgentUse) => Partial<AgentUse>) => {
  const was = uses.get(chat) ?? NO_USE;
  uses.set(chat, { ...was, ...more(was) });
  tellPages();
};

let listening = false;
/** Once, for as long as the app runs, as the pages are. */
function listen(): void {
  if (listening) return;
  listening = true;
  const agentOf = (slot: string) => (isAgentSlot(slot) ? chatOfSlot(slot) : null);
  const works = ({ active }: { active: boolean }, slot: string) => {
    const chat = agentOf(slot);
    if (chat && active) noteUse(chat, () => ({ used: true }));
  };
  onPageEvent("agentStatus", null, works);
  onPageEvent("reading", null, works);
  onPageEvent("agentAsk", null, ({ id }, slot) => {
    const chat = agentOf(slot);
    if (!chat) return;
    change(chat, (all) => agentIn(all, chat, null));
    noteUse(chat, (was) => ({ asks: [...was.asks, id], used: true }));
  });
  onPageEvent("agentAskDone", null, ({ id }, slot) => {
    const chat = agentOf(slot);
    if (chat) noteUse(chat, (was) => ({ asks: was.asks.filter((it) => it !== id) }));
  });
  onPageMoved((slot, url, why) => {
    // A Code pane keeps its own address; its workspace hears it too.
    if (isCodeSlot(slot)) return;
    if (why === "agent") agentPage(slot, url);
    // Closed to save memory: its tab stays, and opens again where the page was.
    else change(chatOfSlot(slot), (all) => (all.tabs.some((tab) => tab.slot === slot) ? goTo(all, slot, url) : all));
  });
  void pagesFound().then(tabsBack);
}
/** The UI loaded again: each chat has the tabs it had. */
function tabsBack(found: readonly BrowserPageRecord[]): void {
  const of = new Map<string, Parameters<typeof tabsAgain>[0][number][]>();
  for (const { slot, page, asked, shown } of found) {
    if (page?.place === "chat" && asked !== null) of.set(page.id, [...(of.get(page.id) ?? []), { slot, url: asked, shown }]);
  }
  for (const [chat, tabs] of of) change(chat, (all) => (untouched(all) ? tabsAgain(tabs) : all));
}

// ── What the human and the agent do ────────────────────────────────────────
export const openAddress = (chat: string, url: string) =>
  change(chat, (all) => {
    const next = openIn(all, chat, url);
    askPage(next.on, url);
    return next;
  });
export const navigateTab = (slot: string, url: string) =>
  change(chatOfSlot(slot), (all) => {
    askPage(slot, url);
    return goTo(all, slot, url);
  });
export const selectTab = (slot: string) => change(chatOfSlot(slot), (all) => select(all, slot));
export const newTab = (chat: string) => change(chat, (all) => addTab(all, chat));

/** Shows the tab something in the chat is about; with `url`, also when it was closed since. */
export function revealTab(slot: string, url?: string): void {
  change(chatOfSlot(slot), (all) => select(url && !all.tabs.some((tab) => tab.slot === slot) ? goTo(all, slot, url) : all, slot));
}

/** Lotus loaded a page for an agent itself. */
export function agentPage(slot: string, url: string): void {
  if (!isAgentSlot(slot)) return navigateTab(slot, url);
  const chat = chatOfSlot(slot);
  change(chat, (all) => agentIn(all, chat, url));
  noteUse(chat, () => ({ used: true }));
}

/** Its page ends too. The agent hears that at its next step there; its other work goes on. */
export function closePreviewTab(slot: string): void {
  const chat = chatOfSlot(slot);
  const empty = tabsOf(chat).tabs.some((tab) => tab.slot === slot && tab.url === null);
  if (isAgentSlot(slot)) {
    void deny(chat);
    void pauseBrowserAgent(slot, false).catch(() => {});
    uses.delete(chat);
  }
  change(chat, (all) => closeTab(all, chat, slot));
  // Nothing was open there, so the agent has lost nothing either.
  if (!empty) closePage(slot).catch((reason: unknown) => console.warn("[Preview]", "close a tab", reason));
}

/**
 * Closes the pages of every chat no longer in `chatIds` (deleted, or archived): a hidden page still
 * holds its memory, and would wait for newer ones to push it out. A Code pane closes its own.
 */
export function pruneChatPages(chatIds: readonly string[]): void {
  const known = new Set(chatIds);
  // After the pages of the last UI are known: one of them may be of a chat that is gone.
  void pagesFound().then(() => prunePages((slot) => isCodeSlot(slot) || known.has(chatOfSlot(slot))));
}

const deny = (chat: string) => Promise.all((uses.get(chat)?.asks ?? []).map((id) => answerBrowserAgent(id, "deny").catch(() => false)));

/** The human does a step in the agent's page: it waits, and hears why. */
export async function takeOver(chat: string): Promise<void> {
  // Paused first: its open question then ends as "they took over", not as a no.
  await pauseBrowserAgent(agentSlot(chat), true);
  noteUse(chat, () => ({ taken: true }));
  await deny(chat);
}
export async function handBack(chat: string): Promise<void> {
  await pauseBrowserAgent(agentSlot(chat), false);
  noteUse(chat, () => ({ taken: false }));
}

// ── Reading it ─────────────────────────────────────────────────────────────
export const usePreviewTabs = (chat: string): PreviewTabs => useSyncExternalStore(subscribe, () => tabsOf(chat), () => tabsOf(chat));

export interface TabView {
  slot: string;
  title: string;
  url: string | null;
  agent: boolean;
  /** Its page was closed to save memory. */
  asleep: boolean;
}
export function useTabViews(chat: string): { views: TabView[]; on: string } {
  const { tabs, on } = usePreviewTabs(chat);
  useSyncExternalStore(subscribe, pagesTurn, () => 0);
  return {
    on,
    views: tabs.map(({ slot, url }) => {
      const page = pageOf(slot);
      const at = placeOf(page) ?? url;
      return { slot, url: at, title: page.title || addressName(at), agent: isAgentSlot(slot), asleep: slot !== on && url !== null && !page.opened };
    }),
  };
}

/** `idle`: it is done there. `taken`: the human has the page now. Null: it has no tab. */
export type AgentTabState = "work" | "need" | "idle" | "taken";

export function useAgentTabState(chat: string | null, working: boolean): AgentTabState | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!chat || !tabsOf(chat).tabs.some((tab) => isAgentSlot(tab.slot))) return null;
      const now = uses.get(chat) ?? NO_USE;
      if (now.taken) return "taken";
      if (now.asks.length > 0 || pageOf(agentSlot(chat)).dialog) return "need";
      return working && now.used ? "work" : "idle";
    },
    () => null,
  );
}

/** Keeps the agent's tab right while its chat is open. `seen`: the human looks at that tab. */
export function useAgentTab(chat: string | null, working: boolean, seen: boolean): AgentTabState | null {
  const state = useAgentTabState(chat, working);
  const there = state !== null;
  useEffect(() => {
    if (!chat || working) return;
    // It asked to open a site and that came to nothing.
    const slot = agentSlot(chat);
    if (tabsOf(chat).tabs.some((tab) => tab.slot === slot && tab.url === null) && !uses.get(chat)?.asks.length) closePreviewTab(slot);
    if (uses.get(chat)?.used) noteUse(chat, () => ({ used: false }));
  }, [chat, working]);
  // After a reload of the window Lotus still knows that the human has the page.
  useEffect(() => {
    if (!chat || !there) return;
    let live = true;
    getBrowserAgentState(agentSlot(chat)).then((now) => live && now && now.paused !== (uses.get(chat)?.taken ?? false) && noteUse(chat, () => ({ taken: now.paused })), () => {});
    return () => {
      live = false;
    };
  }, [chat, there]);
  // Its page is not the one closed to make room while it works there.
  const hold = chat !== null && !seen && (state === "work" || state === "need");
  useEffect(() => {
    if (!hold || !chat) return;
    markPageShown(agentSlot(chat), true);
    return () => markPageShown(agentSlot(chat), false);
  }, [hold, chat]);
  return state;
}

/** The name of the agent's page, for the line in the chat. */
export function useAgentTabTitle(chat: string): string {
  const read = useCallback(() => {
    const slot = agentSlot(chat);
    const page = pageOf(slot);
    return page.title || addressName(placeOf(page) ?? tabsOf(chat).tabs.find((tab) => tab.slot === slot)?.url ?? null);
  }, [chat]);
  return useSyncExternalStore(subscribe, read, read);
}

export function resetPreviewTabsForTest(): void {
  chats.clear();
  uses.clear();
  listening = false;
  resetPagesForTest();
}
