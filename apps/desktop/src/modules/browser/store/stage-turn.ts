"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

// A chat's pages are native views: one place draws them at a time. The place that came on screen
// last has the turn and keeps it while hidden, so switching modes with one place changes nothing.

const turns = new Map<string, object>();
const readers = new Set<() => void>();
const tell = () => readers.forEach((read) => read());
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};

/** Whether this place draws `chat`'s browser now. */
export function useStageTurn(chat: string, visible: boolean): boolean {
  const me = useRef<object>({});
  const holder = useSyncExternalStore(subscribe, useCallback(() => turns.get(chat), [chat]), () => undefined);
  const mine = useSyncExternalStore(subscribe, () => turns.get(chat) === me.current, () => false);
  const free = holder === undefined;
  useLayoutEffect(() => {
    const token = me.current;
    if ((!visible && turns.has(chat)) || turns.get(chat) === token) return;
    turns.set(chat, token);
    tell();
  }, [chat, visible, free]);
  useEffect(() => {
    const token = me.current;
    return () => {
      if (turns.get(chat) !== token) return;
      turns.delete(chat);
      tell();
    };
  }, [chat]);
  return mine;
}
