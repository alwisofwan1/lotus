"use client";

// The Browser panes of Code, for whoever wants one: a link clicked in a pane, an agent that works in a
// browser, or a page that moves here from Chat.

import { useRef, type RefObject } from "react";

import { useLinkSurface } from "@/hooks/useLinkSurface";
import { codeSlot } from "@/modules/browser/domain/page-id";
import { addressOf } from "@/modules/browser/domain/preview";
import { untouched } from "@/modules/browser/domain/preview-tabs";
import { useAgentOpen } from "@/modules/browser/native/page-events";
import { useAgentBrowsers } from "@/modules/browser/store/agent-tabs";
import { useMoveHost } from "@/modules/browser/store/move-hosts";
import { openAddress, startAt, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import { OPEN_PANE_EVENT, type OpenPaneDetail } from "@/modules/chat/ui/timeline/MorningBrief";
import type { Workspace } from "@/modules/codespace/components/types";
import { browserPaneForLink, chatPaneWithoutBrowser } from "@/modules/workspace-shell/services/browser-link";
import { browserInPane, browsersForAgent } from "@/modules/workspace-shell/services/code-browsers";

interface CodeBrowserHostOptions {
  workspacesRef: RefObject<Workspace[]>;
  activeWorkspaceIdRef: RefObject<string | null>;
  focusedCellId: string | null;
  keyboardLive: boolean;
  addCellPane: (workspaceId: string, type: "browser", sourcePaneId?: string) => string;
  removePane: (workspaceId: string, paneId: string) => void;
  linkBrowser: (workspaceId: string, browserId: string, paneId: string | null, chatId?: string) => void;
  isWorkspaceZoomed: (workspace: Workspace) => boolean;
  moveFocusToPane: (paneId: string) => void;
}

/** Returns the ref of the element whose links open in a Browser pane. */
export function useCodeBrowserHost({ workspacesRef, activeWorkspaceIdRef, focusedCellId, keyboardLive, addCellPane, removePane, linkBrowser, isWorkspaceZoomed, moveFocusToPane }: CodeBrowserHostOptions) {
  const activeWorkspace = () => workspacesRef.current.find((candidate) => candidate.id === activeWorkspaceIdRef.current);
  const workspaceOf = (paneId: string) => workspacesRef.current.find((candidate) => candidate.cells.some((cell) => cell.id === paneId));

  /*
    A web link clicked in a pane opens in this workspace's Browser pane (lib/link-router.ts): the
    one linked to that pane, else the first, else a new one beside it. In focus mode the browser
    takes focus, or it would open unseen.
  */
  const linkSurfaceRef = useLinkSurface<HTMLDivElement>((url, origin) => {
    const paneId = origin.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId ?? null;
    const workspace = paneId ? workspaceOf(paneId) : activeWorkspace();
    if (!workspace) return false;
    const browserId = browserPaneForLink(workspace.cells, paneId) ?? addCellPane(workspace.id, "browser", paneId ?? undefined);
    openAddress(browserInPane(workspace.cells, browserId), url);
    if (isWorkspaceZoomed(workspace)) moveFocusToPane(browserId);
    return true;
  });

  /*
    An agent in this workspace wants its browser and none is on screen
    (mockups/browser-agent-navigate.html): its linked Browser pane, else the first, else a new one
    beside the agent, as a clicked link does. Lotus then tells that browser where to go.
  */
  const openBrowserForAgent = (workspaceId: string | null, paneId: string | null) => {
    const workspace = workspacesRef.current.find((candidate) => candidate.id === workspaceId);
    if (!workspace) return null;
    const known = browserPaneForLink(workspace.cells, paneId);
    const browserId = known ?? addCellPane(workspace.id, "browser", paneId ?? undefined);
    if (!known && paneId) linkBrowser(workspace.id, browserId, paneId);
    if (isWorkspaceZoomed(workspace)) moveFocusToPane(browserId);
    return codeSlot(browserId);
  };
  useAgentBrowsers("workspace", (workspaceId, paneId, make) => {
    const there = browsersForAgent(workspacesRef.current.find((candidate) => candidate.id === workspaceId)?.cells ?? [], paneId);
    return there.length > 0 || !make ? there : [openBrowserForAgent(workspaceId, paneId) ?? []].flat();
  });
  // A chat's agent works in its chat's own browser; a pane shows it beside the chat's pane here.
  const openBrowserForChat = (chat: string) => {
    const workspace = keyboardLive ? activeWorkspace() : undefined;
    const pane = workspace && chatPaneWithoutBrowser(workspace.cells, chat);
    if (!workspace || !pane) return;
    const browserId = addCellPane(workspace.id, "browser", pane);
    linkBrowser(workspace.id, browserId, pane, chat);
    if (isWorkspaceZoomed(workspace)) moveFocusToPane(browserId);
  };
  useAgentOpen(({ chat, workspace, paneId }) => (chat ? openBrowserForChat(chat) : openBrowserForAgent(workspace, paneId)));

  // A page from Chat: to the same Browser pane a link from the focused pane would open in.
  const made = useRef(new Set<string>());
  useMoveHost("code", {
    next: () => {
      const workspace = activeWorkspace();
      return workspace ? (workspace.name ?? workspace.label) : null;
    },
    make: () => {
      const workspace = activeWorkspace();
      if (!workspace) return null;
      const from = workspace.cells.some((cell) => cell.id === focusedCellId) ? focusedCellId : null;
      const known = browserPaneForLink(workspace.cells, from);
      if (known) {
        const cell = workspace.cells.find((it) => it.id === known);
        // Not drawn yet since Lotus started: its own page must stay beside the new one.
        if (cell?.type === "browser") startAt(codeSlot(known), addressOf(cell.url));
        return known;
      }
      const browserId = addCellPane(workspace.id, "browser", from ?? undefined);
      made.current.add(browserId);
      return browserId;
    },
    owner: (paneId) => {
      const cell = workspaceOf(paneId)?.cells.find((it) => it.id === paneId);
      return (cell?.type === "browser" && cell.linkedPaneId) || paneId;
    },
    show: (paneId) => window.dispatchEvent(new CustomEvent<OpenPaneDetail>(OPEN_PANE_EVENT, { detail: { paneId } })),
    // A pane that was added for that page only goes with it.
    left: (paneId) => {
      const workspace = workspaceOf(paneId);
      if (made.current.delete(paneId) && workspace && workspace.cells.length > 1 && untouched(tabsOf(codeSlot(paneId)))) removePane(workspace.id, paneId);
    },
  });
  return linkSurfaceRef;
}
