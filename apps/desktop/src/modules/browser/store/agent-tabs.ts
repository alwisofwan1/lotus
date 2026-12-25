"use client";

// An agent looks at, opens, shows and closes tabs, its own and the human's (`lotus_browser_tabs`,
// mockups/browser-tabs-agent.html). Rust asks (browser_agent_nav/tabs.rs); the tabs are kept here, so
// the answer comes from here. The pages themselves Rust opens, with the same rules as every other one.

import { useEffect, useRef } from "react";

import { answerBrowserAgentView, type BrowserAgentTabsRequest } from "@/lib/tauri/browser-preview";
import { agentSlot, agentTabSlot, browserOfSlot, canvasSlot, pageIdOf } from "../domain/page-id";
import { addressName, untouched } from "../domain/preview-tabs";
import { onPageEvent } from "../native/page-events";
import { isLivePage, pageOf, placeOf } from "./pages";
import { agentClose, agentNewTab, agentTab, closePreviewTab, revealTab, tabsOf, useAgentTab, type AgentTabState } from "./preview-tabs-store";

/**
 * The browsers an agent may use, the one it works in first. `whose`: its Code workspace, or its Canvas
 * terminal. `make`: open one when there is none.
 */
type FindBrowsers = (whose: string, pane: string | null, make: boolean) => string[];
const finders = new Map<"workspace" | "terminal", FindBrowsers>();

function browsersFor({ action, chat, workspace, terminal, paneId }: BrowserAgentTabsRequest): string[] {
  const make = action === "own" || action === "new";
  if (terminal) {
    const found = finders.get("terminal")?.(terminal, paneId, make) ?? [];
    // Its Canvas is not on screen (another project, or Chat): what it has open there goes on.
    const its = canvasSlot(terminal);
    return found.length > 0 || untouched(tabsOf(its)) ? found : [its];
  }
  if (chat) return [chat];
  return workspace ? (finders.get("workspace")?.(workspace, paneId, make) ?? []) : [];
}

function answerOf(request: BrowserAgentTabsRequest): Record<string, unknown> {
  const { action, paneId, agent, slots, show } = request;
  const browsers = browsersFor(request);
  const [first] = browsers;
  if (!first && action !== "list") {
    return { error: request.terminal ? "Your Canvas is not on screen, so Lotus could not open a browser there." : "No browser is open next to you, and Lotus could not open one." };
  }
  const theirs = (slot: string) => browsers.find((browser) => browserOfSlot(slot) === browser && tabsOf(browser).tabs.some((tab) => tab.slot === slot));
  const own = (browser: string) => agentTabSlot(browser, paneId);
  let slot: string | null = null;
  let closed = 0;
  if (action === "own") slot = agentTab(first, paneId);
  else if (action === "new") slot = agentNewTab(first, show, agent);
  else if (action === "drop") slots.filter(theirs).forEach(closePreviewTab);
  else if (action === "select") {
    slot = slots.find(theirs) ?? null;
    if (slot) revealTab(slot);
  } else if (action === "close") {
    for (const browser of browsers) {
      const here = slots.filter((it) => theirs(it) === browser);
      if (here.length > 0) closed += agentClose(browser, here, agent, own(browser));
    }
  }
  const tabs = browsers.flatMap((browser) => {
    const { tabs: all, on } = tabsOf(browser);
    return all.map((tab) => {
      const page = pageOf(tab.slot);
      const url = placeOf(page) ?? tab.url;
      const whose = pageIdOf(tab.slot);
      const owner = !whose?.agent ? "human" : tab.slot === own(browser) ? "you" : "another agent";
      return { slot: tab.slot, page: whose, url, title: page.title ?? tab.title ?? addressName(url), owner, onScreen: tab.slot === on, asleep: url !== null && !isLivePage(tab.slot) };
    });
  });
  return { slot, closed, tabs };
}

let answering = false;
/** Once, for as long as the app runs. */
function answerAgents(): void {
  if (answering) return;
  answering = true;
  onPageEvent("agentTabs", null, (request) => {
    let answer: Record<string, unknown>;
    try {
      answer = answerOf(request);
    } catch (reason) {
      answer = { error: reason instanceof Error ? reason.message : String(reason) };
    }
    answerBrowserAgentView(request.id, answer).catch((reason: unknown) => console.warn("[Preview]", "tabs for an agent", reason));
  });
}

/** Code, or a Canvas, says which browsers an agent there may use. */
export function useAgentBrowsers(kind: "workspace" | "terminal", find: FindBrowsers): void {
  const latest = useRef(find);
  useEffect(() => {
    latest.current = find;
  });
  useEffect(() => {
    answerAgents();
    const ask: FindBrowsers = (...request) => latest.current(...request);
    finders.set(kind, ask);
    return () => {
      if (finders.get(kind) === ask) finders.delete(kind);
    };
  }, [kind]);
}

/** The own tab of a chat's agent, while the chat is open. */
export function useChatAgentTab(chat: string | null, working: boolean, seen: boolean): AgentTabState | null {
  useEffect(answerAgents, []);
  return useAgentTab(chat && agentSlot(chat), working, seen);
}

export function resetAgentTabsForTest(): void {
  answering = false;
  finders.clear();
}
