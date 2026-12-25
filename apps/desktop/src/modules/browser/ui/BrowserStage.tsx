"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { bindBrowserAgent, type BrowserReader } from "@/lib/tauri/browser-preview";
import type { DesignReport } from "../domain/design-notes";
import type { ShownPage } from "../domain/page-context";
import { isAgentSlot, pageIdOf } from "../domain/page-id";
import { moveOffer } from "../store/move-hosts";
import { handBack, navigateTab, newTab, takeOver, useAgentClosed, useAgentTab, useAgentTabState, useMovedIn, usePreviewTabs, type AgentOf } from "../store/preview-tabs-store";
import { BrowserSurface } from "./BrowserSurface";
import { NewTabButton, PreviewTabRow, TakeOverButton } from "./PreviewTabs";

export interface BrowserStageProps {
  /** The slot of its first tab: the chat, `codeSlot(pane)` or `canvasSlot(terminal)`. */
  browser: string;
  /** The agent(s) next to it. */
  reader: BrowserReader;
  /** The name an agent's cursor shows when no pane names it. */
  agentName: string;
  agentOf: AgentOf;
  /** An agent's own tab that may ask before it is there. */
  waitsFor?: string;
  root?: string;
  detected?: { url: string; command: string | null } | null;
  /** The agent the notes went to still works on them. */
  working: boolean;
  onNotes: (slot: string, report: DesignReport) => void;
  onShown?: (page: ShownPage | null) => void;
  onAsk?: (text: string) => void;
  /** The human is done in an agent's page: it goes on. */
  onHandedBack?: (slot: string) => void;
  /** On screen now, and has focus. */
  active?: boolean;
  shortcut?: boolean;
  /** Where the bar draws, or the tab row when there are tabs; the bar then moves above the page. */
  head: Element | null;
  barExtra?: ReactNode;
  /** A row under the bar (the notes that wait, on a Canvas). */
  tray?: ReactNode;
  /** False: its pages stay here (a chat's own browser, seen in Code). */
  movable?: boolean;
  onOpenBeside?: (url: string) => void;
}

/** A tab that is not on screen: a question about it must reach the human ("Needs you"). */
function Aside({ slot, reader: { kind, id }, name }: { slot: string; reader: BrowserReader; name: string }) {
  useEffect(() => {
    void bindBrowserAgent(slot, { kind, id }, name, true, pageIdOf(slot)).catch(() => {});
    return () => void bindBrowserAgent(slot, null).catch(() => {});
  }, [slot, kind, id, name]);
  return null;
}

/** An agent's own tab, in Code or on a Canvas. A chat's is kept by the chat, which also runs with no browser open. */
function OwnTab({ slot, working, seen }: { slot: string; working: boolean; seen: boolean }) {
  useAgentTab(slot, working, seen);
  return null;
}

/** One Lotus Browser with its tabs, in Chat, in Code and on a Canvas: one page on screen (mockups/browser-tabs-agent.html, A). */
export function BrowserStage({ browser, reader, agentName, agentOf, waitsFor, detected = null, onNotes, onShown, onHandedBack, head, barExtra, movable = true, ...rest }: BrowserStageProps) {
  const { tabs, on } = usePreviewTabs(browser);
  const tab = tabs.find((it) => it.slot === on) ?? tabs[0];
  const own = isAgentSlot(tab.slot);
  const closed = useAgentClosed(browser) !== null;
  const moved = useMovedIn(browser) !== null;
  const rowed = tabs.length > 1 || closed || moved;
  const agent = agentOf(tab.slot, null);
  const state = useAgentTabState(own ? tab.slot : null, agent.working);
  const aside = new Set([...tabs.map((it) => it.slot), ...(waitsFor ? [waitsFor] : [])].filter((slot) => slot !== tab.slot));

  // A new tab is there to type an address in.
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    if (!fresh) return;
    const place = [box?.parentElement, head].find((it) => it?.querySelector(".chat-stage-url"));
    place?.querySelector<HTMLInputElement>(".chat-stage-url")?.focus();
    // Only a new tab takes the caret, not a header that draws later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh]);
  const add = () => {
    newTab(browser);
    setFresh((n) => n + 1);
  };

  const quietly = (step: Promise<unknown>) => void step.catch((reason: unknown) => console.warn("[Preview]", "take over", reason));
  const row = rowed && <PreviewTabRow browser={browser} agentOf={agentOf} onNew={add} />;
  return (
    <>
      <span ref={setBox} hidden />
      {[...aside].map((slot) => (
        <Aside key={slot} slot={slot} reader={reader} name={agentOf(slot, null).name} />
      ))}
      {reader.kind !== "chat" && tabs.filter((it) => isAgentSlot(it.slot)).map(({ slot }) => <OwnTab key={slot} slot={slot} working={agentOf(slot, null).working} seen={slot === tab.slot} />)}
      {row && box && (head ? createPortal(row, head) : row)}
      <BrowserSurface
        key={tab.slot}
        slot={tab.slot}
        url={tab.url}
        reader={reader}
        agentName={own ? agent.name : agentName}
        barSlot={rowed ? null : head}
        detected={detected}
        barExtra={
          <>
            {own ? <TakeOverButton agent={agent.name} state={state} onTake={() => quietly(takeOver(tab.slot))} onGive={() => quietly(handBack(tab.slot).then(() => onHandedBack?.(tab.slot)))} /> : barExtra}
            {!rowed && tab.url && <NewTabButton onNew={add} />}
          </>
        }
        onNavigate={(url) => navigateTab(tab.slot, url)}
        onNotes={(report) => onNotes(tab.slot, report)}
        onShown={onShown}
        moveTo={movable && !own ? () => moveOffer(tab.slot, tab.url) : undefined}
        {...rest}
      />
    </>
  );
}
