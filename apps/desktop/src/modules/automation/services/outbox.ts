import type { AutomationDraft, HeldKind, HeldSend, OutboxOutcome } from "./automation-api";

/** Every item an action in the outbox covers: hidden from every list while it waits. */
export function heldIds(held: readonly HeldSend[]): Set<string> {
  return new Set(held.flatMap((h) => (h.covers.length ? h.covers : [h.draftId])));
}

/** `list` without what waits in the outbox. Returns `list` itself when nothing does. */
export function withoutHeld<T extends Pick<AutomationDraft, "id">>(list: T[], held: readonly HeldSend[]): T[] {
  if (held.length === 0) return list;
  const ids = heldIds(held);
  return list.filter((item) => !ids.has(item.id));
}

const WAITING: Record<HeldKind, string> = {
  send: "Sending review",
  send_all: "Sending all reviews",
  approve: "Approving",
  post_result: "Posting result",
  discard: "Discarding",
  answer: "Sending answer",
};

const DONE: Record<HeldKind, string> = {
  send: "Review sent",
  send_all: "Reviews sent",
  approve: "Approved",
  post_result: "Result posted",
  discard: "Discarded",
  answer: "Answer sent",
};

const FAILED: Record<HeldKind, string> = {
  send: "Review not sent",
  send_all: "Not every review was sent",
  approve: "Not approved",
  post_result: "Result not posted",
  discard: "Not discarded",
  answer: "Answer not sent",
};

/** What the toast says while an action waits, with how many items it covers when more than one. */
export function heldLabel(held: HeldSend): string {
  const extra = held.covers.length > 1 ? ` (${held.covers.length})` : "";
  return `${WAITING[held.kind]}${extra}`;
}

/** What the toast says once it went. */
export function outcomeLabel(outcome: OutboxOutcome): string {
  const head = outcome.ok ? DONE[outcome.kind] : FAILED[outcome.kind];
  return outcome.message ? `${head}: ${outcome.message}` : head;
}
