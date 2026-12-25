"use client";

// The ways into a chat or a pane from anywhere in Lotus: the shell goes to the right mode first.

import { useEffect } from "react";

import { useMoveHost, wantStage } from "@/modules/browser/store/move-hosts";
import { displayTitle } from "@/modules/chat/domain/rail";
import type { ChatThread } from "@/modules/chat/runtime/chat-runtime-client";
import { OPEN_PANE_EVENT, OPEN_THREAD_EVENT, type OpenPaneDetail, type OpenThreadDetail } from "@/modules/chat/ui/timeline/MorningBrief";
import type { JumpTarget } from "@/modules/workspace-shell/services/jump-items";

interface ShellDoorsOptions {
  jumpTo: (target: JumpTarget) => void;
  openLotusBot: () => void;
  threads: readonly ChatThread[];
  activeId: string | null;
}

/** The chat a page from Code goes to: the open one, else the newest. Only a chat on this Mac has a Preview. */
export function chatForPage(threads: readonly ChatThread[], activeId: string | null): ChatThread | null {
  const able = threads.filter((thread) => !thread.archived && !thread.machine && thread.runner !== "api");
  return able.find((thread) => thread.id === activeId) ?? able.reduce<ChatThread | null>((last, thread) => (last && last.updatedAt >= thread.updatedAt ? last : thread), null);
}

export function useShellDoors({ jumpTo, openLotusBot, threads, activeId }: ShellDoorsOptions): void {
  // The morning brief's sheet opens a thread or LotusBot from any route (#388).
  useEffect(() => {
    const onOpenThread = (event: Event) => {
      const threadId = (event as CustomEvent<OpenThreadDetail>).detail?.threadId;
      if (threadId) jumpTo({ kind: "thread", threadId });
      else openLotusBot();
    };
    window.addEventListener(OPEN_THREAD_EVENT, onOpenThread);
    return () => window.removeEventListener(OPEN_THREAD_EVENT, onOpenThread);
  }, [jumpTo, openLotusBot]);
  // A waiting terminal pane from the brief (#400): Code focuses it; a canvas pane opens its canvas.
  useEffect(() => {
    const onOpenPane = (event: Event) => {
      const detail = (event as CustomEvent<OpenPaneDetail>).detail;
      if (!detail?.paneId) return;
      if (detail.surface === "canvas") jumpTo({ kind: "mode", mode: "canvas" });
      else jumpTo({ kind: "pane", paneId: detail.paneId });
    };
    window.addEventListener(OPEN_PANE_EVENT, onOpenPane);
    return () => window.removeEventListener(OPEN_PANE_EVENT, onOpenPane);
  }, [jumpTo]);
  // A page from Code (mockups/browser-move-page.html).
  useMoveHost("chat", {
    next: () => {
      const chat = chatForPage(threads, activeId);
      return chat && (chat.title ? displayTitle(chat.title) : "Untitled chat");
    },
    make: () => chatForPage(threads, activeId)?.id ?? null,
    owner: (chat) => chat,
    show: (chat) => {
      wantStage(chat);
      jumpTo({ kind: "thread", threadId: chat });
    },
  });
}
