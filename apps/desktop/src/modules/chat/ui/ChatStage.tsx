"use client";

import { useState, type ReactNode } from "react";

import { useSurfaceVisible } from "@/lib/surface-visible";
import type { DesignReport } from "@/modules/browser/domain/design-notes";
import type { ShownPage } from "@/modules/browser/domain/page-context";
import { agentSlot, isAgentSlot } from "@/modules/browser/domain/page-id";
import { usePreviewTabs } from "@/modules/browser/store/preview-tabs-store";
import { useStageTurn } from "@/modules/browser/store/stage-turn";
import { BrowserStage } from "@/modules/browser/ui/BrowserStage";
import { readQuotes, writeQuotes } from "../domain/quotes";

interface ChatStageProps {
  threadId: string;
  agentName: string;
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
  movable?: boolean;
}

/**
 * One chat's browser. The same chat can be open in Chat mode and in a Code pane; a page is one
 * native view, so only the place on screen last draws it.
 */
export function ChatStage(props: ChatStageProps): ReactNode {
  const visible = useSurfaceVisible() && props.active !== false;
  return useStageTurn(props.threadId, visible) ? <Stage {...props} /> : null;
}

/** Chat's Preview: the human's pages and the agent's own, one on screen. */
function Stage({ threadId, agentName, headSlot, onShown, working, ...rest }: ChatStageProps) {
  const { on } = usePreviewTabs(threadId);
  /** The Workbench header's slot, where the address draws, or the tab row; the address then moves above the page. */
  const [here, setHere] = useState<HTMLElement | null>(null);
  const head = headSlot ?? here?.closest(".chat-changes")?.querySelector(".chat-drawer-slot") ?? null;
  // Ask agent: the problem waits as a quote in this chat's composer, as a Review note does.
  const ask = (text: string) => writeQuotes(threadId, [...readQuotes(threadId), { id: crypto.randomUUID(), text, at: Date.now() }]);
  return (
    <>
      <span ref={setHere} hidden />
      <BrowserStage
        browser={threadId}
        reader={{ kind: "chat", id: threadId }}
        agentName={agentName}
        agentOf={() => ({ name: agentName, working })}
        waitsFor={agentSlot(threadId)}
        working={working}
        head={head}
        onAsk={ask}
        // The agent's own page needs no name; the human's does, since the agent looks at its own first.
        onShown={(page) => onShown(page && !isAgentSlot(on) ? { ...page, target: `lotus-browser-embed-main--${on}` } : page)}
        {...rest}
      />
    </>
  );
}
