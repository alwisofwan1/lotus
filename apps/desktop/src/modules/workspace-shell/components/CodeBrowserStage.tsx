"use client";

import { useEffect, useRef, useState } from "react";

import type { BrowserCellData } from "@/modules/codespace/components/types";
import type { DesignReport } from "@/modules/browser/domain/design-notes";
import type { ShownPage } from "@/modules/browser/domain/page-context";
import { codeSlot, isAgentSlot, pageIdOf } from "@/modules/browser/domain/page-id";
import { addressOf } from "@/modules/browser/domain/preview";
import { startAt, usePreviewTabs } from "@/modules/browser/store/preview-tabs-store";
import { BrowserStage } from "@/modules/browser/ui/BrowserStage";
import { BrowserLinkChip } from "./BrowserLinkChip";

interface CodeBrowserStageProps {
  cell: BrowserCellData;
  workspaceId: string;
  /** Who its picks go to, and the agents of the workspace. */
  link?: Parameters<typeof BrowserLinkChip>[0];
  /** The pane's header. */
  head: Element | null;
  active: boolean;
  shortcut: boolean;
  working: boolean;
  agentWorking?: (paneId: string) => boolean;
  /** The workspace keeps the address of the tab on screen: it names the pane, and finds its agent. */
  onUrlChange: (url: string) => void;
  onNotes: (slot: string, report: DesignReport) => void;
  onHandedBack: (by: string | undefined) => void;
  onOpenBeside?: (url: string) => void;
  onAsk?: (text: string) => void;
  onShown?: (page: ShownPage | null) => void;
}

/** A Code Browser pane: the same browser as Chat's Preview, with a tab for each agent that works in it. */
export function CodeBrowserStage({ cell, workspaceId, link, onUrlChange, onHandedBack, onShown, agentWorking, ...rest }: CodeBrowserStageProps) {
  const browser = codeSlot(cell.id);
  useState(() => startAt(browser, addressOf(cell.url)));
  const { tabs, on } = usePreviewTabs(browser);
  const url = tabs.find((tab) => tab.slot === on)?.url ?? null;

  // One way only: whoever sends this pane somewhere opens the address in its tabs.
  const tell = useRef(onUrlChange);
  useEffect(() => {
    tell.current = onUrlChange;
  });
  // Its last page went away (closed, or moved to Chat): it must not come back at the next start.
  const empty = url === null && tabs.length === 1;
  useEffect(() => {
    if (url || empty) tell.current(url ?? "");
  }, [url, empty]);

  const agentOf = (slot: string, who: string | null) => {
    const by = pageIdOf(slot)?.by;
    return { name: link?.agents.find((agent) => agent.id === by)?.name ?? who ?? "Agent", working: by !== undefined && (agentWorking?.(by) ?? false) };
  };
  return (
    <BrowserStage
      browser={browser}
      reader={{ kind: "workspace", id: workspaceId }}
      agentName="Agent"
      agentOf={agentOf}
      root={cell.cwd}
      barExtra={link ? <BrowserLinkChip {...link} /> : null}
      onHandedBack={(slot) => onHandedBack(pageIdOf(slot)?.by)}
      // With more tabs than one the agent must hear which page is meant: it looks at its own first.
      onShown={onShown && ((page) => onShown(page && tabs.length > 1 && !isAgentSlot(on) ? { ...page, target: `lotus-browser-embed-main--${on}` } : page))}
      {...rest}
    />
  );
}
