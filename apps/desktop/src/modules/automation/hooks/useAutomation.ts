"use client";

import { useCallback, useEffect, useState } from "react";

import { LOTUS_SETTINGS_CHANGED_EVENT } from "@/modules/settings/services/settings-events";

import type {
  AgentPreset,
  Automation,
  AutomationClient,
  AutomationDraft,
  AutomationRun,
  GhAccount,
  HeldSend,
  SlackStatus,
  Subscribe,
} from "../services/automation-api";
import { heldIds, withoutHeld } from "../services/outbox";

export type AutomationState = {
  loaded: boolean;
  error: string | null;
  automations: Automation[];
  drafts: AutomationDraft[];
  runs: AutomationRun[];
  presets: AgentPreset[];
  ghAccounts: GhAccount[];
  slack: SlackStatus | null;
  results: AutomationDraft[];
  /** PR reviews already sent, newest first. */
  sent: AutomationDraft[];
  /** Answered Asks, newest first. */
  answered: AutomationDraft[];
  /**
   * Actions waiting in the outbox (Undo after Send). What they cover is left out of `drafts` and
   * `results`, as if already gone, and kept in `heldItems` so the toast can name it.
   */
  held: HeldSend[];
  heldItems: AutomationDraft[];
  refresh: () => Promise<void>;
};

/** Everything the Automation panel shows, re-read whenever Rust says something changed. */
export function useAutomation(client: AutomationClient, subscribe: Subscribe): AutomationState {
  const [state, setState] = useState<Omit<AutomationState, "refresh">>({
    loaded: false,
    error: null,
    automations: [],
    drafts: [],
    runs: [],
    presets: [],
    ghAccounts: [],
    slack: null,
    results: [],
    sent: [],
    answered: [],
    held: [],
    heldItems: [],
  });

  const refresh = useCallback(async () => {
    try {
      const [automations, allDrafts, runs, presets, ghAccounts, slack, allResults, sent, answered, outbox] = await Promise.all([
        client.list(),
        client.drafts(),
        client.runs(50),
        client.presets(),
        client.ghAccounts(),
        client.slackStatus().catch(() => null),
        client.results(30).catch(() => []),
        client.sentReviews(20).catch(() => []),
        client.answeredAsks(20).catch(() => []),
        Promise.resolve(client.outbox?.() ?? []).catch((): HeldSend[] => []),
      ]);
      // The outbox is optional: anything but a list reads as nothing held, never as a failed load.
      const held: HeldSend[] = Array.isArray(outbox) ? outbox : [];
      const covered = heldIds(held);
      const drafts = withoutHeld(allDrafts, held);
      const results = withoutHeld(allResults, held);
      const heldItems = [...allDrafts, ...allResults].filter((d, i, all) => covered.has(d.id) && all.findIndex((x) => x.id === d.id) === i);
      setState({ loaded: true, error: null, automations, drafts, runs, presets, ghAccounts, slack, results, sent, answered, held, heldItems });
    } catch (error) {
      setState((prev) => ({ ...prev, loaded: true, error: String(error) }));
    }
  }, [client]);

  useEffect(() => {
    void refresh();
    return subscribe(() => void refresh());
  }, [refresh, subscribe]);

  // A preset saved here or in Tasks lands in settings.json; re-read so the Agent row sees it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = () => void refresh();
    window.addEventListener(LOTUS_SETTINGS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(LOTUS_SETTINGS_CHANGED_EVENT, handler);
  }, [refresh]);

  return { ...state, refresh };
}
