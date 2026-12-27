"use client";
import { useSyncExternalStore } from "react";
import type { PagePart } from "./board-page";

/** The part of a page the next message is about. One at a time, and only while its page is selected. */
let part: PagePart | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const boardPartStore = {
  get: () => part,
  set(next: PagePart | null) {
    if (next === part) return;
    part = next;
    listeners.forEach((listener) => listener());
  },
  /** Lets go of the part of this page only. */
  leave(nodeId: string) {
    if (part?.nodeId === nodeId) boardPartStore.set(null);
  },
};

export const useBoardPart = (): PagePart | null => useSyncExternalStore(subscribe, boardPartStore.get, () => null);
