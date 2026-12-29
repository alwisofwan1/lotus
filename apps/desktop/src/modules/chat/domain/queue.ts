// The queue: messages written while a turn runs, held in Lotus until that turn ends, then sent one
// by one as turns of their own (mockups/chat-queue.html). Held here, not handed to the CLI, so
// they can still be edited, removed or steered in. Pure: the store lives in view-model/useChatQueue.

import { readRequestIds } from "./composer";
import { notesLabel } from "@/modules/browser/domain/design-notes";
import { splitPage } from "@/modules/browser/domain/page-context";
import { splitPicks } from "@/modules/browser/domain/preview";
import { splitQuotes } from "./quotes";
import type { Attachment } from "./thread-event";
import type { ThreadState } from "./thread-state";
import { waitsOnAgents } from "./timeline";

export interface QueuedMessage {
  /** Also the `clientRequestId` it is sent with, so its echo says it arrived. */
  id: string;
  /** The words as they go out, quotes and picks already folded in. */
  text: string;
  attachments: Attachment[];
}

/** A queued message as a person reads it: `before` holds what is folded in, `typed` their own words. */
export function queuedParts(text: string): { before: string; typed: string; shown: string } {
  const { page, text: paged } = splitPage(text);
  const { picks, text: picked } = splitPicks(paged);
  const { quotes, text: typed } = splitQuotes(picked);
  if (!page && picks.length === 0 && quotes.length === 0) return { before: "", typed: text, shown: text };
  if (!text.endsWith(typed)) return { before: "", typed: text, shown: text };
  const shown = [typed, picks.length > 0 && notesLabel(picks.length), !typed && picks.length === 0 && (quotes[0] ?? page?.url)].filter(Boolean).join(" · ");
  return { before: text.slice(0, text.length - typed.length), typed, shown };
}

export interface ThreadQueue {
  items: QueuedMessage[];
  /** Restored after a reload: it waits for the user instead of firing into an idle chat. */
  held: boolean;
  /** The id taken off the head and sent, until a turn shows it was read. One at a time. */
  inFlight: string | null;
}

export const EMPTY_QUEUE: ThreadQueue = { items: [], held: false, inFlight: null };

/**
 * waiting: a turn runs, or the last message sent has not arrived yet.
 * paused: nothing runs, but the user stopped (or the turn failed, or the app reloaded); only the
 *   user sends the next one.
 * ready: the head may go now.
 */
export type QueuePhase = "waiting" | "paused" | "ready";

export function queuePhase(queue: ThreadQueue, state: ThreadState | null, editing: string | null = null): QueuePhase {
  if (!state || queue.items.length === 0) return "waiting";
  if (queue.inFlight && !readRequestIds(state).has(queue.inFlight)) return "waiting";
  const last = state.turns.at(-1);
  // A turn that only waits for agents reads a message at once.
  if (last?.status === "running" && !waitsOnAgents(state)) return "waiting";
  if (queue.held || last?.status === "interrupted" || last?.status === "failed") return "paused";
  // The head is open in its editor: it goes once saved, not with the words half changed.
  if (queue.items[0].id === editing) return "waiting";
  return "ready";
}

export function enqueue(queue: ThreadQueue, message: QueuedMessage): ThreadQueue {
  return { ...queue, items: [...queue.items, message] };
}

/** Takes one message out: it is removed, or steered in now. */
export function withoutMessage(queue: ThreadQueue, id: string): ThreadQueue {
  const items = queue.items.filter((m) => m.id !== id);
  return items.length === queue.items.length ? queue : settle({ ...queue, items });
}

/** New words for a queued message; empty words remove it. */
export function editMessage(queue: ThreadQueue, id: string, text: string): ThreadQueue {
  if (text.trim() === "") return withoutMessage(queue, id);
  return { ...queue, items: queue.items.map((m) => (m.id === id ? { ...m, text } : m)) };
}

/** Takes the head to send it; the queue waits for its echo before the next one. */
export function takeHead(queue: ThreadQueue): { queue: ThreadQueue; head: QueuedMessage } | null {
  const [head, ...items] = queue.items;
  if (!head) return null;
  return { head, queue: { items, held: false, inFlight: head.id } };
}

/** The send failed: the message goes back to the front and the queue pauses, so nothing is lost. */
export function putBack(queue: ThreadQueue, head: QueuedMessage): ThreadQueue {
  return {
    items: queue.items.some((m) => m.id === head.id) ? queue.items : [head, ...queue.items],
    held: true,
    inFlight: queue.inFlight === head.id ? null : queue.inFlight,
  };
}

/** Clears `inFlight` once a turn shows the message arrived. Same object when nothing changed. */
export function release(queue: ThreadQueue, state: ThreadState | null): ThreadQueue {
  if (!queue.inFlight || !state || !readRequestIds(state).has(queue.inFlight)) return queue;
  return settle({ ...queue, inFlight: null });
}

/** A queue with nothing in it holds nothing back either. */
function settle(queue: ThreadQueue): ThreadQueue {
  return queue.items.length === 0 && queue.held ? { ...queue, held: false } : queue;
}

/** What survives a reload: the messages, held. `inFlight` is not kept; its echo is in the thread. */
export function restoredQueue(items: unknown): ThreadQueue {
  if (!Array.isArray(items)) return EMPTY_QUEUE;
  const kept = items.filter(
    (m): m is QueuedMessage =>
      !!m && typeof m === "object" && typeof m.id === "string" && typeof m.text === "string" && Array.isArray(m.attachments),
  );
  return kept.length === 0 ? EMPTY_QUEUE : { items: kept, held: true, inFlight: null };
}

/** Drops every waiting message; one already sent stays tracked until it arrives. */
export function clearQueue(queue: ThreadQueue): ThreadQueue {
  return queue.items.length === 0 ? queue : { ...queue, items: [], held: false };
}
