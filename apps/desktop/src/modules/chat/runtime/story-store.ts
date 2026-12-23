import { useSyncExternalStore } from "react";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { getLatestStory, markStorySeen, storySeenAt, type LatestStory } from "./story-client";

/** The newest story and whether the user saw it: the corner slip reads it, the chat marks it seen. */
export interface StoryState {
  latest: LatestStory | null;
  seenAt: number;
}

const EMPTY: StoryState = { latest: null, seenAt: 0 };
let state = EMPTY;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function set(next: Partial<StoryState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function load() {
  getLatestStory().then(
    (latest) => set({ latest }),
    () => {},
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching) {
    set({ seenAt: storySeenAt() });
    load();
    stopWatching = subscribeToAutomationChanges(load);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

export function useStorySlip(): LatestStory | null {
  const { latest, seenAt } = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  return latest && latest.story.at > seenAt ? latest : null;
}

/** The story told at `at` was seen, in the chat or in the corner: it and older ones stay quiet. */
export function sawStory(at: number): void {
  if (at <= state.seenAt) return;
  markStorySeen(at);
  set({ seenAt: storySeenAt() });
}

/** Tests only. */
export function resetStoryStore(): void {
  stopWatching?.();
  stopWatching = null;
  listeners.clear();
  state = EMPTY;
}
