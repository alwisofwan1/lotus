"use client";

import { useEffect, useState, type ComponentProps } from "react";

import "@/styles/chat.css";
import { listChatThreads } from "@/modules/chat/runtime/chat-runtime-client";
import { ChatStage } from "@/modules/chat/ui/ChatStage";

type StageProps = ComponentProps<typeof ChatStage>;

/** A chat's own browser in a Code pane: the same pages, tabs and rules as its Preview in Chat mode. */
export function CodeChatStage({ chatId, ...rest }: Omit<StageProps, "threadId" | "agentName" | "detected"> & { chatId: string }) {
  const [name, setName] = useState("Agent");
  useEffect(() => {
    let live = true;
    listChatThreads().then(
      (threads) => {
        const found = threads.find((thread) => thread.id === chatId)?.agentName;
        if (live && found) setName(found);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [chatId]);
  return <ChatStage key={chatId} threadId={chatId} agentName={name} detected={null} movable={false} {...rest} />;
}
