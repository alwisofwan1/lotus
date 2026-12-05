"use client";

import { useEffect, useState } from "react";

import type { AutomationClient, AutomationDraft, Subscribe } from "../services/automation-api";
import { waitingItems } from "../services/inbox-model";
import { withoutHeld } from "../services/outbox";

const NONE: AutomationDraft[] = [];

/**
 * The rows that wait for a human, as the Inbox lists them (`waitingItems`: one row per PR, a
 * result counted once). Kept apart from `useAutomation` so a closed panel reads two lists, not
 * four. Results that fail to load count as none; any other failure reads as empty: a badge, or a
 * host's Needs-you queue, must never throw.
 */
export function usePendingDrafts(client: AutomationClient, subscribe: Subscribe): AutomationDraft[] {
  const [waiting, setWaiting] = useState<AutomationDraft[]>(NONE);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void Promise.all([client.drafts(), Promise.resolve(client.results?.()).catch(() => []), Promise.resolve(client.outbox?.()).catch(() => [])])
        .then(([drafts, results, held]) => {
          const list = (value: unknown) => (Array.isArray(value) ? (value as AutomationDraft[]) : []);
          // What waits in the outbox (Undo after Send) no longer counts as waiting for you.
          const outbox = Array.isArray(held) ? held : [];
          if (alive) setWaiting(waitingItems(withoutHeld(list(drafts), outbox), withoutHeld(list(results), outbox)));
        })
        .catch(() => alive && setWaiting(NONE));
    read();
    const unsubscribe = subscribe(read);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [client, subscribe]);
  return waiting;
}

/** How many rows wait for a human, for the window-rail badge: the same count as the Inbox. */
export function usePendingDraftCount(client: AutomationClient, subscribe: Subscribe): number {
  return usePendingDrafts(client, subscribe).length;
}
