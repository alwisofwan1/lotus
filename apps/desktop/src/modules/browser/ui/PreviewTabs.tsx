"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import "@/styles/preview-tabs.css";
import { agentSlot, browserPage } from "../domain/page-id";
import { agentColour, siteHue } from "../domain/preview-tabs";
import { goBack, PLACE_NAME } from "../store/move-hosts";
import { closePreviewTab, selectTab, undoClose, useAgentClosed, useAgentTabTitle, useMovedIn, usePreviewTabs, useTabViews, type AgentOf, type AgentTabState, type TabView } from "../store/preview-tabs-store";

// Mockup: mockups/browser-tabs-agent.html, layout A, the same in Chat, in Code and on a Canvas. The row is there
// only when there is something to choose, or to undo.

const toneOf = (agent: string) => ({ "--agent": agentColour(agent) }) as CSSProperties;

function AgentMark({ state }: { state: AgentTabState }) {
  return (
    <span className="pt-dot" data-state={state} aria-hidden>
      <i />
    </span>
  );
}

function SiteMark({ title, url }: { title: string; url: string | null }) {
  return (
    <span className="pt-fav" data-hue={siteHue(url) ?? undefined} aria-hidden>
      {(Array.from(title.trim())[0] ?? "·").toUpperCase()}
    </span>
  );
}

function hintOf({ title, url, agent, asleep }: TabView): string {
  const says = agent
    ? { work: `${agent.name} is working here`, need: `${agent.name} needs you`, idle: `${agent.name} is done here`, taken: `You took this page from ${agent.name}` }[agent.state]
    : null;
  return [title, url, says ?? (asleep ? "Asleep. It loads again when you open it" : null)].filter(Boolean).join(" · ");
}

export function NewTabButton({ onNew }: { onNew: () => void }) {
  return (
    <button type="button" className="pt-add" aria-label="New tab" title="New tab" onClick={onNew}>
      <Plus size={15} aria-hidden />
    </button>
  );
}

/** An agent closed tabs of the human: said once, with the way back. */
function ClosedByAgent({ browser }: { browser: string }) {
  const closed = useAgentClosed(browser);
  if (!closed) return null;
  const { who, tabs } = closed;
  const what = tabs.length === 1 ? (tabs[0].tab.title ?? "a tab") : `${tabs.length} tabs`;
  return (
    <div className="pt-undo" role="status">
      <span>
        {who} closed {what}
      </span>
      <button type="button" title={`${who} closed ${what}. Open ${tabs.length === 1 ? "it" : "them"} again`} onClick={() => undoClose(browser)}>
        Undo
      </button>
    </div>
  );
}

/** The human moved a page here: said once, with the way back (mockups/browser-move-page.html). */
function MovedHere({ browser }: { browser: string }) {
  const place = browserPage(useMovedIn(browser)?.from ?? "")?.place;
  if (!place) return null;
  const from = `Moved from ${PLACE_NAME[place]}`;
  return (
    <div className="pt-undo" role="status">
      <span>{from}</span>
      <button type="button" title={`${from}. Put the page back there`} onClick={() => goBack(browser)}>
        Move back
      </button>
    </div>
  );
}

export function PreviewTabRow({ browser, agentOf, onNew }: { browser: string; agentOf: AgentOf; onNew: () => void }) {
  const { views, on } = useTabViews(browser, agentOf);
  const list = useRef<HTMLDivElement>(null);
  // Only a tab that comes while the row is there slides in, or one that was just moved here.
  const moved = useMovedIn(browser)?.slot;
  const [first] = useState(() => new Set(views.map((tab) => tab.slot).filter((slot) => slot !== moved)));
  useEffect(() => {
    list.current?.querySelector("[data-on]")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [on, views.length]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const at = views.findIndex((tab) => tab.slot === on);
    const next = (at + (event.key === "ArrowRight" ? 1 : -1) + views.length) % views.length;
    selectTab(views[next].slot);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div className="pt-row">
      <div ref={list} className="pt-list" role="tablist" aria-label="Pages" onKeyDown={onKeyDown}>
        {views.map((tab) => {
          const agent = tab.agent && tab.agent.state !== "taken" ? tab.agent : null;
          return (
            <div key={tab.slot} className="pt-tab" role="presentation" data-on={tab.slot === on || undefined} data-asleep={tab.asleep || undefined} data-new={!first.has(tab.slot) || undefined} style={agent ? toneOf(agent.name) : undefined}>
              <button type="button" className="pt-go" role="tab" aria-selected={tab.slot === on} tabIndex={tab.slot === on ? 0 : -1} title={hintOf(tab)} onClick={() => selectTab(tab.slot)}>
                {agent ? <AgentMark state={agent.state} /> : <SiteMark title={tab.title} url={tab.url} />}
                <span className="pt-title">{tab.title}</span>
                {agent && (
                  <span className="pt-who" data-need={agent.state === "need" || undefined}>
                    {agent.state === "need" ? "Needs you" : agent.name}
                  </span>
                )}
              </button>
              {tab.slot === on && (
                <button type="button" className="pt-x" aria-label={`Close ${tab.title}`} title="Close" onClick={() => closePreviewTab(tab.slot)}>
                  <X size={11} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <NewTabButton onNew={onNew} />
      <ClosedByAgent browser={browser} />
      <MovedHere browser={browser} />
    </div>
  );
}

/** In the bar of an agent's page: the human does a step there, then gives it back. */
export function TakeOverButton({ agent, state, onTake, onGive }: { agent: string; state: AgentTabState | null; onTake: () => void; onGive: () => void }) {
  if (state === "taken") {
    return (
      <button type="button" className="pt-act" data-main title={`${agent} goes on from here`} onClick={onGive}>
        Hand back to {agent}
      </button>
    );
  }
  if (state !== "work" && state !== "need") return null;
  return (
    <button type="button" className="pt-act" data-main={state === "need" || undefined} title={`${agent} waits while you use this page`} onClick={onTake}>
      Take over
    </button>
  );
}

/** One quiet line in the chat while the agent has a page of its own in use. */
export function AgentTabLine({ chat, agent, state, staged, onShow }: { chat: string; agent: string; state: AgentTabState | null; staged: boolean; onShow: () => void }) {
  const title = useAgentTabTitle(chat);
  const { on } = usePreviewTabs(chat);
  if (state === null || state === "idle") return null;
  const seen = staged && on === agentSlot(chat);
  return (
    <button type="button" className="pt-line" style={toneOf(agent)} onClick={onShow}>
      <AgentMark state={state} />
      <span>
        <b>{title}</b> · {state === "taken" ? "with you" : state === "need" ? "needs you" : "working"}
      </span>
      {!seen && <span>Show</span>}
    </button>
  );
}
