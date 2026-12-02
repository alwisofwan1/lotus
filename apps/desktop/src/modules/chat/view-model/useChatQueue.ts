"use client";

import { useCallback, useSyncExternalStore } from "react";

import { EMPTY_QUEUE, restoredQueue, type ThreadQueue } from "../domain/queue";

// One queue per thread, shared by every ChatPage that shows it (a pane and the Chat page can show
// the same thread): two copies would each send the head. Kept in localStorage so a reload keeps
// the words; they come back held.

const PREFIX = "lotus.chat.queue.";
const queues = new Map<string, ThreadQueue>();
const listeners = new Set<() => void>();

function load(threadId: string): ThreadQueue {
  let queue = queues.get(threadId);
  if (!queue) {
    try {
      queue = restoredQueue(JSON.parse(localStorage.getItem(PREFIX + threadId) ?? "null"));
    } catch {
      queue = EMPTY_QUEUE;
    }
    queues.set(threadId, queue);
  }
  return queue;
}

function save(threadId: string, queue: ThreadQueue): void {
  try {
    if (queue.items.length === 0) localStorage.removeItem(PREFIX + threadId);
    else localStorage.setItem(PREFIX + threadId, JSON.stringify(queue.items));
  } catch {
    // Storage full or off: the queue lives until the app closes.
  }
}

/** Applies `change` to a thread's queue and returns the result. Synchronous, so a caller that
 *  takes the head and sends it can never race a second caller into taking the same one. */
export function updateQueue(threadId: string, change: (queue: ThreadQueue) => ThreadQueue): ThreadQueue {
  const before = load(threadId);
  const after = change(before);
  if (after === before) return before;
  queues.set(threadId, after);
  if (after.items !== before.items) save(threadId, after);
  listeners.forEach((notify) => notify());
  return after;
}

export function readQueue(threadId: string): ThreadQueue {
  return load(threadId);
}

/** Drops the queues of threads that are gone. `threadIds` must be the whole list. */
export function pruneQueues(threadIds: readonly string[]): void {
  try {
    const keep = new Set(threadIds.map((id) => PREFIX + id));
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX) && !keep.has(key)) gone.push(key);
    }
    gone.forEach((key) => {
      localStorage.removeItem(key);
      queues.delete(key.slice(PREFIX.length));
    });
  } catch {
    // Storage off: nothing was kept.
  }
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useChatQueue(threadId: string | null): ThreadQueue {
  const read = useCallback(() => (threadId ? load(threadId) : EMPTY_QUEUE), [threadId]);
  return useSyncExternalStore(subscribe, read, () => EMPTY_QUEUE);
}
