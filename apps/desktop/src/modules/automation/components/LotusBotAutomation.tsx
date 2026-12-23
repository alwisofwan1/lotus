"use client";

import { ChevronLeft, Settings2 } from "lucide-react";
import { useState } from "react";

import { DetailSection, Switch } from "@/components/resource/resource-kit";
import { useLotusSettings } from "@/modules/lotus-settings/lotus-settings-context";

import type { Automation, AutomationClient, AutomationRun } from "../services/automation-api";
import { triggerOf } from "../services/automation-list";
import { lotusBotSentence } from "../services/lotusbot-kinds";
import { RunRow } from "./AutomationDetail";
import { TriggerIcon } from "./InstalledTab";

/** The newest runs are enough here: what they told is in LotusBot's chat. */
const RUNS_SHOWN = 50;

/** An automation LotusBot owns: what it does, on or off, its runs, and the way to its settings. */
export function LotusBotAutomation({
  automation: a,
  runs,
  client,
  onBack,
}: {
  automation: Automation;
  runs: AutomationRun[];
  client: AutomationClient;
  onBack: () => void;
}) {
  const { openSettings } = useLotusSettings();
  const [error, setError] = useState<string | null>(null);
  const own = runs.filter((r) => r.automationId === a.id).slice(0, RUNS_SHOWN);
  const toggle = (on: boolean) => {
    setError(null);
    client.setEnabled(a.id, on).catch((e: unknown) => setError(String(e)));
  };
  return (
    <div className="au-page">
      <header className="au-page-head">
        <button type="button" className="rs-icon-button au-page-back" aria-label="Back to automations" title="Automations" onClick={onBack}>
          <ChevronLeft size={15} strokeWidth={1.75} aria-hidden />
        </button>
        <span className="au-page-glyph" aria-hidden>
          <TriggerIcon kind={triggerOf(a).kind} size={16} />
        </span>
        <div className="au-page-id">
          <h1 className="au-page-name">{a.name}</h1>
        </div>
        <span className="au-page-actions">
          <button type="button" className="rs-button" onClick={() => openSettings({ section: "lotusbot" })}>
            <Settings2 size={12} aria-hidden />
            Settings
          </button>
          <Switch checked={a.enabled} onChange={toggle} label={a.enabled ? "Turn off" : "Turn on"} />
        </span>
      </header>
      {error ? (
        <p className="au-error au-notice" role="alert">
          {error}
        </p>
      ) : null}
      <p className="au-recipe">{lotusBotSentence(a)}</p>
      <DetailSection title="Runs" id="au-runs">
        {own.length === 0 ? (
          <p className="au-page-quiet">No runs yet. A run starts only when there is something to tell.</p>
        ) : (
          <ul className="au-runs" aria-label="Runs">
            {own.map((run) => (
              <RunRow key={run.id} run={run} client={client} kind={a.actionKind} />
            ))}
          </ul>
        )}
      </DetailSection>
    </div>
  );
}
