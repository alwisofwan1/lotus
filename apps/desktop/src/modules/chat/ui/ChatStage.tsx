"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useSurfaceVisible } from "@/lib/surface-visible";
import { bindBrowserAgent } from "@/lib/tauri/browser-preview";
import type { DesignReport } from "@/modules/browser/domain/design-notes";
import type { ShownPage } from "@/modules/browser/domain/page-context";
import { agentSlot, isAgentSlot, pageIdOf } from "@/modules/browser/domain/page-id";
import { readQuotes, writeQuotes } from "../domain/quotes";
import { handBack, navigateTab, newTab, takeOver, usePreviewTabs, type AgentTabState } from "@/modules/browser/store/preview-tabs-store";
import { useStageTurn } from "@/modules/browser/store/stage-turn";
import { BrowserSurface } from "@/modules/browser/ui/BrowserSurface";
import { NewTabButton, PreviewTabRow, TakeOverButton } from "@/modules/browser/ui/PreviewTabs";

interface ChatStageProps {
  threadId: string;
  agentName: string;
  /** What the agent does in its own tab; null while it has none. */
  agentState: AgentTabState | null;
  root?: string;
  detected: { url: string; command: string | null } | null;
  working: boolean;
  onNotes: (slot: string, report: DesignReport) => void;
  onShown: (page: ShownPage | null) => void;
  /** The human is done in the agent's page: it goes on. */
  onHandedBack: () => void;
  /** A Code pane: on screen now, and has focus. */
  active?: boolean;
  shortcut?: boolean;
  /** A Code pane's header, where the bar (or the tab row) draws. */
  headSlot?: Element | null;
  onOpenBeside?: (url: string) => void;
}

/**
 * One chat's browser. The same chat can be open in Chat mode and in a Code pane; a page is one
 * native view, so only the place on screen last draws it.
 */
export function ChatStage(props: ChatStageProps): ReactNode {
  const visible = useSurfaceVisible() && props.active !== false;
  return useStageTurn(props.threadId, visible) ? <Stage {...props} /> : null;
}

/** Chat's Preview: the human's pages and the agent's own, one on screen (mockups/browser-tabs.html, A). */
function Stage({ threadId, agentName, agentState, headSlot, onNotes, onShown, onHandedBack, ...rest }: ChatStageProps) {
  const { tabs, on } = usePreviewTabs(threadId);
  const tab = tabs.find((it) => it.slot === on) ?? tabs[0];
  const theirs = isAgentSlot(tab.slot);
  const many = tabs.length > 1;

  // The agent's tab is not on screen, yet a question about it must reach the human: "Needs you".
  useEffect(() => {
    if (theirs) return;
    const slot = agentSlot(threadId);
    void bindBrowserAgent(slot, { kind: "chat", id: threadId }, agentName, true, pageIdOf(slot)).catch(() => {});
    return () => void bindBrowserAgent(slot, null).catch(() => {});
  }, [theirs, threadId, agentName]);

  /** The Workbench header's slot, where the address draws, or the tab row; the address then moves above the page. */
  const [here, setHere] = useState<HTMLElement | null>(null);
  const head = headSlot ?? here?.closest(".chat-changes")?.querySelector(".chat-drawer-slot") ?? null;

  // A new tab is there to type an address in.
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    if (fresh) here?.parentElement?.querySelector<HTMLInputElement>(".chat-stage-url")?.focus();
  }, [fresh, here]);
  const add = () => {
    newTab(threadId);
    setFresh((n) => n + 1);
  };

  // Ask agent: the problem waits as a quote in this chat's composer, as a Review note does.
  const ask = (text: string) => writeQuotes(threadId, [...readQuotes(threadId), { id: crypto.randomUUID(), text, at: Date.now() }]);
  const quietly = (step: Promise<unknown>) => void step.catch((reason: unknown) => console.warn("[Preview]", "take over", reason));
  const row = many && <PreviewTabRow chat={threadId} agent={agentName} state={agentState} onNew={add} />;
  return (
    <>
      <span ref={setHere} hidden />
      {row && here && (head ? createPortal(row, head) : row)}
      <BrowserSurface
        key={tab.slot}
        slot={tab.slot}
        url={tab.url}
        reader={{ kind: "chat", id: threadId }}
        agentName={agentName}
        barSlot={many ? null : head}
        barExtra={
          <>
            {theirs && <TakeOverButton agent={agentName} state={agentState} onTake={() => quietly(takeOver(threadId))} onGive={() => quietly(handBack(threadId).then(onHandedBack))} />}
            {!many && tab.url && <NewTabButton onNew={add} />}
          </>
        }
        onNavigate={(url) => navigateTab(tab.slot, url)}
        onNotes={(report) => onNotes(tab.slot, report)}
        onAsk={ask}
        // The agent's own page needs no name; the human's does, since the agent looks at its own first.
        onShown={(page) => onShown(page && !theirs ? { ...page, target: `lotus-browser-embed-main--${tab.slot}` } : page)}
        {...rest}
      />
    </>
  );
}
