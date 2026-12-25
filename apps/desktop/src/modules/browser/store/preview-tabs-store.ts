"use client";

// Which pages each chat's Preview has, what each page says of itself, and what the agent does in its
// own tab. Kept while Lotus runs, also for the tabs and the chats that are not on screen.

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import {
  answerBrowserAgent,
  getBrowserAgentState,
  listenBrowserAgentAsk,
  listenBrowserAgentAskDone,
  listenBrowserAgentStatus,
  listenBrowserDialog,
  listenBrowserPreviewLoad,
  listenBrowserPreviewTitle,
  listenBrowserReading,
  pauseBrowserAgent,
} from "@/lib/tauri/browser-preview";
import { addTab, addressName, agentIn, agentSlot, chatOfSlot, closeTab, firstTabs, goTo, isAgentSlot, openIn, select, type PreviewTabs } from "../domain/preview-tabs";
import { homeOf, onBrowserClosed, openedAt, viewOf } from "../native/agent-pages";
import { closeLiveBrowser, markBrowserShown } from "../native/live-browsers";
import { hideSteps } from "./agent-steps-store";

/** What a page says of itself: where it is now, and its name. */
export interface PageFacts {
  here: string | null;
  title: string | null;
  /** A file is served from localhost; the bar shows its `file://` address instead. */
  file: { served: string; address: string } | null;
}
interface AgentUse {
  asks: readonly string[];
  /** Its page asks the human something (an alert, a prompt). */
  dialog: string | null;
  /** It did something there since this work began. */
  used: boolean;
  /** The human took the page over. */
  taken: boolean;
}

const NO_FACTS: PageFacts = { here: null, title: null, file: null };
const NO_USE: AgentUse = { asks: [], dialog: null, used: false, taken: false };
const chats = new Map<string, PreviewTabs>();
const facts = new Map<string, PageFacts>();
const uses = new Map<string, AgentUse>();
let turn = 0;
const readers = new Set<() => void>();
const tell = () => {
  turn++;
  readers.forEach((read) => read());
};
const subscribe = (read: () => void) => {
  listen();
  readers.add(read);
  return () => void readers.delete(read);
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
  tell();
}
const learn = (slot: string, more: Partial<PageFacts>) => {
  facts.set(slot, { ...(facts.get(slot) ?? NO_FACTS), ...more });
  tell();
};
const noteUse = (chat: string, more: (was: AgentUse) => Partial<AgentUse>) => {
  const was = uses.get(chat) ?? NO_USE;
  uses.set(chat, { ...was, ...more(was) });
  tell();
};

/** The slot in a browser's label, `…--<slot>`. */
const slotIn = (label: string) => label.slice(label.indexOf("--") + 2);

let listening = false;
/** Once, for as long as the app runs, as the pages are. */
function listen(): void {
  if (listening) return;
  listening = true;
  const agentOf = (label: string) => (isAgentSlot(slotIn(label)) ? chatOfSlot(slotIn(label)) : null);
  void listenBrowserPreviewLoad(({ label, phase, url, file }) => {
    const slot = slotIn(label);
    const was = facts.get(slot) ?? NO_FACTS;
    learn(slot, {
      file: url && file ? { served: url, address: file } : null,
      ...(url && /^(https?|file):/i.test(url) ? { here: url } : {}),
      ...(phase === "started" && url && url !== was.here ? { title: null } : {}),
    });
  });
  void listenBrowserPreviewTitle((label, title) => learn(slotIn(label), { title }));
  void listenBrowserAgentStatus(({ label, active }) => {
    const chat = agentOf(label);
    if (chat && active) noteUse(chat, () => ({ used: true }));
  });
  void listenBrowserReading(({ label, active }) => {
    const chat = agentOf(label);
    if (chat && active) noteUse(chat, () => ({ used: true }));
  });
  void listenBrowserAgentAsk(({ label, id }) => {
    const chat = agentOf(label);
    if (!chat) return;
    change(chat, (all) => agentIn(all, chat, null));
    noteUse(chat, (was) => ({ asks: [...was.asks, id], used: true }));
  });
  void listenBrowserAgentAskDone(({ label, id }) => {
    const chat = agentOf(label);
    if (chat) noteUse(chat, (was) => ({ asks: was.asks.filter((it) => it !== id) }));
  });
  void listenBrowserDialog((note) => {
    const chat = agentOf(note.label);
    if (chat) noteUse(chat, (was) => ({ dialog: note.phase === "open" ? note.id : was.dialog === note.id ? null : was.dialog }));
  });
  // Closed to save memory: its tab stays, and opens again where the page was.
  onBrowserClosed((slot) => {
    const at = placeOf(slot);
    // A Code pane keeps its own address: its workspace is told, not a chat's tabs.
    if (slot.startsWith("code-")) return void (at && codeClosed.forEach((closed) => closed(slot, at)));
    if (at) change(chatOfSlot(slot), (all) => (all.tabs.some((tab) => tab.slot === slot) ? goTo(all, slot, at) : all));
    else tell();
  });
}

const codeClosed = new Set<(slot: string, at: string) => void>();
/** Runs `closed` for each Code pane's page closed to save memory, with the address it was at. */
export function useClosedCodePages(closed: (slot: string, at: string) => void): void {
  const latest = useRef(closed);
  useEffect(() => {
    latest.current = closed;
  });
  useEffect(() => {
    listen();
    const tellLatest = (slot: string, at: string) => latest.current(slot, at);
    codeClosed.add(tellLatest);
    return () => void codeClosed.delete(tellLatest);
  }, []);
}

/** A page's own address: a file's `file://` one, not where Lotus serves it. */
function placeOf(slot: string): string | null {
  const { here, file } = facts.get(slot) ?? NO_FACTS;
  return file && file.served === here ? file.address : here;
}

/** What is known of the page `slot` has open at `url`, for a bar that comes back to it. */
export const factsOf = (slot: string, url: string | null): PageFacts => (url && openedAt.get(slot) === url ? facts.get(slot) : undefined) ?? NO_FACTS;

// ── What the human and the agent do ────────────────────────────────────────
/** What the last page said does not fit the next one. */
const left = (all: PreviewTabs, slot: string, url: string) => all.tabs.some((tab) => tab.slot === slot && tab.url !== url) && facts.delete(slot);
export const openAddress = (chat: string, url: string) =>
  change(chat, (all) => {
    const next = openIn(all, chat, url);
    left(all, next.on, url);
    return next;
  });
export const navigateTab = (slot: string, url: string) =>
  change(chatOfSlot(slot), (all) => {
    left(all, slot, url);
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
  if (slot.startsWith("code-")) return;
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
  openedAt.delete(slot);
  homeOf.delete(slot);
  viewOf.delete(slot);
  facts.delete(slot);
  change(chat, (all) => closeTab(all, chat, slot));
  // Nothing was open there, so the agent has lost nothing either.
  if (!empty) closeLiveBrowser(slot).catch((reason: unknown) => console.warn("[Preview]", "close a tab", reason));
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
  useSyncExternalStore(subscribe, () => turn, () => 0);
  return {
    on,
    views: tabs.map(({ slot, url }) => {
      const at = placeOf(slot) ?? url;
      return { slot, url: at, title: facts.get(slot)?.title || addressName(at), agent: isAgentSlot(slot), asleep: slot !== on && url !== null && !openedAt.has(slot) };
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
      if (now.asks.length > 0 || now.dialog) return "need";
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
    markBrowserShown(agentSlot(chat), true);
    return () => markBrowserShown(agentSlot(chat), false);
  }, [hold, chat]);
  return state;
}

/** The name of the agent's page, for the line in the chat. */
export function useAgentTabTitle(chat: string): string {
  const read = useCallback(() => {
    const slot = agentSlot(chat);
    return facts.get(slot)?.title || addressName(placeOf(slot) ?? tabsOf(chat).tabs.find((tab) => tab.slot === slot)?.url ?? null);
  }, [chat]);
  return useSyncExternalStore(subscribe, read, read);
}

export function resetPreviewTabsForTest(): void {
  chats.clear();
  facts.clear();
  uses.clear();
  listening = false;
  tell();
}
