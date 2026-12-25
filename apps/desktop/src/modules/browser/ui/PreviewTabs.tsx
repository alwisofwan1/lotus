"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";

import "@/styles/preview-tabs.css";
import { agentSlot } from "../domain/page-id";
import { agentColour, siteHue } from "../domain/preview-tabs";
import { closePreviewTab, selectTab, useAgentTabTitle, usePreviewTabs, useTabViews, type AgentTabState, type TabView } from "../store/preview-tabs-store";

// Mockup: mockups/browser-tabs.html, layout A. The row is there only when there is something to choose.

const toneOf = (agent: string) => ({ "--agent": agentColour(agent) }) as CSSProperties;

function AgentMark({ state }: { state: AgentTabState | null }) {
  return (
    <span className="pt-dot" data-state={state ?? "idle"} aria-hidden>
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

function hintOf(tab: TabView, agent: string, state: AgentTabState | null): string {
  const says = tab.agent
    ? { work: `${agent} is working here`, need: `${agent} needs you`, idle: `${agent} is done here`, taken: `You took this page from ${agent}` }[state ?? "idle"]
    : tab.asleep
      ? "Asleep. It loads again when you open it"
      : null;
  return [tab.title, tab.url, says].filter(Boolean).join(" · ");
}

export function NewTabButton({ onNew }: { onNew: () => void }) {
  return (
    <button type="button" className="pt-add" aria-label="New tab" title="New tab" onClick={onNew}>
      <Plus size={15} aria-hidden />
    </button>
  );
}

export function PreviewTabRow({ chat, agent, state, onNew }: { chat: string; agent: string; state: AgentTabState | null; onNew: () => void }) {
  const { views, on } = useTabViews(chat);
  const list = useRef<HTMLDivElement>(null);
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
    <div className="pt-row" style={toneOf(agent)}>
      <div ref={list} className="pt-list" role="tablist" aria-label="Pages" onKeyDown={onKeyDown}>
        {views.map((tab) => {
          const mine = tab.agent && state !== "taken";
          return (
            <div key={tab.slot} className="pt-tab" role="presentation" data-on={tab.slot === on || undefined} data-asleep={tab.asleep || undefined}>
              <button type="button" className="pt-go" role="tab" aria-selected={tab.slot === on} tabIndex={tab.slot === on ? 0 : -1} title={hintOf(tab, agent, state)} onClick={() => selectTab(tab.slot)}>
                {mine ? <AgentMark state={state} /> : <SiteMark title={tab.title} url={tab.url} />}
                <span className="pt-title">{tab.title}</span>
                {mine && (
                  <span className="pt-who" data-need={state === "need" || undefined}>
                    {state === "need" ? "Needs you" : agent}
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
    </div>
  );
}

/** In the bar of the agent's page: the human does a step there, then gives it back. */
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
