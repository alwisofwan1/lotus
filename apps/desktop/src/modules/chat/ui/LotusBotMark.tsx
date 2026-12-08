"use client";
import { useEffect, useState } from "react";
import { soulAvatar } from "../domain/lotusbot-soul";
import { getLotusBotSoul, onChatRailChange } from "../runtime/chat-runtime-client";

/** LotusBot's avatar from its Soul (#383): the emoji picked in Settings, else its name's initial. Saving a Soul moves the rail, so it reads again then. */
export function useLotusBotAvatar(enabled: boolean): string {
  const [avatar, setAvatar] = useState("L");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = () => void getLotusBotSoul().then(({ soul }) => live && setAvatar(soulAvatar(soul)), () => {});
    read();
    const stop = onChatRailChange(read);
    return () => {
      live = false;
      stop();
    };
  }, [enabled]);
  return avatar;
}

/** Drawn where other chats show their runner's logo. */
export function LotusBotMark({ text }: { text: string }) {
  return (
    <span aria-hidden className="chat-lotusbot-mark">
      {text}
    </span>
  );
}
