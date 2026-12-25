// The tabs of one Lotus Browser, in Chat, in Code or on a Canvas (mockups/browser-tabs-agent.html, A). Each
// tab is a browser slot of the human's, or an agent's own one. `browser` is its name (domain/page-id.ts).

import { agentTabSlot, browserOfSlot, isAgentSlot, tabSlot } from "./page-id";

export interface PreviewTab {
  slot: string;
  /** The address it was asked to open; null for an empty tab. */
  url: string | null;
  /** The name its page had when Lotus last closed, until the page says it again. */
  title?: string | null;
}
export interface PreviewTabs {
  tabs: PreviewTab[];
  /** The slot on screen. */
  on: string;
  /** Number of the next tab: a closed one's name is not used again. */
  next: number;
}

export const firstTabs = (browser: string): PreviewTabs => addTab({ tabs: [], on: browser, next: 1 }, browser);

const has = (all: PreviewTabs, slot: string) => all.tabs.some((tab) => tab.slot === slot);
export const untouched = (all: PreviewTabs) => all.tabs.length === 1 && all.tabs[0].url === null;

/** `slot` goes to `url`; a tab that was closed comes back. */
export function goTo(all: PreviewTabs, slot: string, url: string): PreviewTabs {
  if (!has(all, slot)) return { ...all, tabs: [...all.tabs, { slot, url }] };
  return { ...all, tabs: all.tabs.map((tab) => (tab.slot === slot ? { slot, url } : tab)) };
}

export function select(all: PreviewTabs, slot: string): PreviewTabs {
  return has(all, slot) ? { ...all, on: slot } : all;
}

/** A new, empty tab. `show` false: the human stays where they are. */
export function addTab(all: PreviewTabs, browser: string, show = true): PreviewTabs {
  let n = all.next;
  // After a reload of the UI the count starts again, beside tabs it finds there. A page that moved
  // away kept its name.
  while (has(all, tabSlot(browser, n)) || browserOfSlot(tabSlot(browser, n)) !== browser) n++;
  const slot = tabSlot(browser, n);
  return { tabs: [...all.tabs, { slot, url: null }], on: show ? slot : all.on, next: n + 1 };
}

/** An address the human opened from the chat: in their own tab, never the agent's. */
export function openIn(all: PreviewTabs, browser: string, url: string): PreviewTabs {
  const mine = isAgentSlot(all.on) ? all.tabs.findLast((tab) => !isAgentSlot(tab.slot))?.slot : all.on;
  const ready = mine ? all : addTab(all, browser);
  const slot = mine ?? ready.on;
  return { ...goTo(ready, slot, url), on: slot };
}

/** An agent's own tab opens (`url` null: it still asks for it). The human stays where they are, unless they had nothing open. */
export function agentIn(all: PreviewTabs, browser: string, url: string | null, by?: string | null): PreviewTabs {
  const slot = agentTabSlot(browser, by);
  if (has(all, slot)) return url === null ? all : goTo(all, slot, url);
  if (untouched(all)) return { ...all, tabs: [{ slot, url }], on: slot };
  return { ...all, tabs: [...all.tabs, { slot, url }] };
}

/** Closing the last tab leaves an empty one; else the next one along is shown. */
export function closeTab(all: PreviewTabs, browser: string, slot: string): PreviewTabs {
  const at = all.tabs.findIndex((tab) => tab.slot === slot);
  if (at < 0) return all;
  const tabs = all.tabs.filter((tab) => tab.slot !== slot);
  if (tabs.length === 0) return addTab({ ...all, tabs }, browser);
  return { ...all, tabs, on: all.on === slot ? tabs[Math.min(at, tabs.length - 1)].slot : all.on };
}

export interface ClosedTab {
  tab: PreviewTab;
  /** Where it was in the row. */
  at: number;
}
/** Tabs come (back) in, each `at` its place: closed by an agent, or moved. `on` is what the human looks at then. */
export function reopen(all: PreviewTabs, closed: readonly ClosedTab[], on: string): PreviewTabs {
  // The empty tab that stood in for the last one goes again.
  const tabs = untouched(all) ? [] : [...all.tabs];
  for (const { tab, at } of [...closed].sort((a, b) => a.at - b.at)) if (!tabs.some(({ slot }) => slot === tab.slot)) tabs.splice(at, 0, tab);
  if (tabs.length === 0) return all;
  return { ...all, tabs, on: [on, all.on].find((slot) => tabs.some((tab) => tab.slot === slot)) ?? tabs[0].slot };
}

/**
 * The tabs a browser has when the UI starts, with the pages Rust still keeps in it (`shown`: the
 * later the higher). Nothing kept: the human's own page seen last is on.
 */
export function tabsAgain(found: readonly (PreviewTab & { shown: number })[], kept?: PreviewTabs): PreviewTabs {
  const pages = found.map(({ slot, url }) => ({ slot, url }));
  if (kept && !untouched(kept)) {
    const open = new Map(pages.map((page) => [page.slot, page]));
    return { ...kept, tabs: [...kept.tabs.map((tab) => ({ ...tab, ...open.get(tab.slot) })), ...pages.filter((page) => !has(kept, page.slot))] };
  }
  const last = (some: typeof found) => some.reduce((a, b) => (b.shown > a.shown ? b : a)).slot;
  const mine = found.filter((tab) => !isAgentSlot(tab.slot));
  return { tabs: pages, on: last(mine.length ? mine : found), next: 2 };
}

const COLOURS = ["#6d4fd8", "#0f8a6a", "#c2410c", "#2563eb", "#be185d", "#7c6f12"]; // color-literal-ok: as agent_color() in browser_agent.rs
export function agentColour(name: string): string {
  let hash = 5381;
  for (const byte of new TextEncoder().encode(name)) hash = (Math.imul(hash, 33) ^ byte) >>> 0;
  return COLOURS[hash % COLOURS.length];
}

/** What a tab is called before its page says its name: "pricing", else the host. */
export function addressName(url: string | null): string {
  if (!url) return "New tab";
  try {
    const at = new URL(url);
    const last = at.pathname.split("/").filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : at.host || url;
  } catch {
    return url;
  }
}

/** Pages of one site have one colour. */
export function siteHue(url: string | null): number | null {
  if (!url) return null;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // as written
  }
  return Array.from(host).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % 4;
}
