"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { useLotusSettings } from "@/modules/lotus-settings/lotus-settings-context";
import { rememberedNotes } from "../domain/lotusbot-memory";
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

/** The folder of the LotusBot thread on screen; null in every other chat (#386). */
export const LotusBotFolderContext = createContext<string | null>(null);

/** Under a LotusBot reply: one quiet chip per note the turn wrote; a click opens Settings › LotusBot. */
export function RememberedChips({ paths }: { paths: readonly string[] }) {
  const folder = useContext(LotusBotFolderContext);
  const { openSettings } = useLotusSettings();
  const names = folder ? rememberedNotes(paths, folder) : [];
  if (names.length === 0) return null;
  return (
    <div className="chat-remembered" aria-label="Saved to Memory">
      {names.map((name) => (
        <button key={name} type="button" className="chat-remembered-chip" onClick={() => openSettings({ section: "lotusbot" })}>
          <span aria-hidden>✦</span>
          Remembered · {name}
        </button>
      ))}
    </div>
  );
}
