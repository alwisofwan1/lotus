"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { SettingRow } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";
import { SettingToggleRow } from "../components/SettingToggleRow";
import {
  DEFAULT_WATCH,
  checkLotusBotWatch,
  getLotusBotWatch,
  saveLotusBotWatch,
  watchStatus,
  type LotusBotWatch,
  type SlackWatch,
  type WatchForm,
} from "../services/lotusbot-watch";
import { OPEN_AUTOMATION_EVENT } from "../services/morning-summary";

const SLACK_OFF: SlackWatch = { mentions: true, dms: true };

/**
 * Settings › LotusBot › Slack watch (ADR-0072, mockups/lotusbot-slack-watch.html): one switch makes
 * (or turns on) an ordinary Automation. It stays in Automations with its runs; this is the short
 * way to it.
 */
export function LotusBotWatchSection() {
  const [saved, setSaved] = useState<LotusBotWatch | null>(null);
  const [form, setForm] = useState<WatchForm>(DEFAULT_WATCH);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const show = useCallback((watch: LotusBotWatch | null) => {
    setNow(Date.now());
    if (!watch) return;
    setSaved(watch);
    setForm({ enabled: watch.enabled, config: watch.config });
  }, []);

  useEffect(() => {
    let live = true;
    const read = () => void getLotusBotWatch().then((w) => live && show(w), (e) => live && setError(String(e)));
    read();
    const stop = subscribeToAutomationChanges(read);
    // The watch checks once a minute; so does its status line.
    const tick = window.setInterval(read, 60_000);
    return () => {
      live = false;
      stop();
      window.clearInterval(tick);
    };
  }, [show]);

  const save = (next: WatchForm) => {
    setForm(next);
    setError(null);
    // Nothing is made until the user first turns it on.
    if (!saved && !next.enabled) return;
    saveLotusBotWatch(next).then(show, (e) => {
      setError(`Not saved: ${e}`);
      if (saved) setForm({ enabled: saved.enabled, config: saved.config });
    });
  };
  const slack = form.config.sources.slack ?? SLACK_OFF;
  const saveSlack = (patch: Partial<SlackWatch>) =>
    save({ ...form, config: { ...form.config, sources: { ...form.config.sources, slack: { ...slack, ...patch } } } });

  const check = () => {
    setChecking(true);
    setError(null);
    checkLotusBotWatch()
      .then(show, (e) => setError(String(e)))
      .finally(() => setChecking(false));
  };

  const off = !form.enabled;
  return (
    <SettingsSection
      label="Slack watch"
      description="LotusBot tells you when a Slack message needs you. When there is nothing new, it uses no model. Review requests your review automation takes stay there."
    >
      <SettingToggleRow title="Watch Slack" checked={form.enabled} onChange={(enabled) => save({ ...form, enabled })} />
      <SettingToggleRow
        title="Messages that mention you"
        description="In channels, threads and group messages."
        checked={slack.mentions}
        disabled={off}
        onChange={(mentions) => saveSlack({ mentions })}
      />
      <SettingToggleRow title="Direct messages" description="Also when they do not mention you." checked={slack.dms} disabled={off} onChange={(dms) => saveSlack({ dms })} />
      <SettingToggleRow
        title="Show a slip in the corner"
        description="Only for messages that need you. Off: they wait in LotusBot."
        checked={form.config.slip}
        disabled={off}
        onChange={(slip) => save({ ...form, config: { ...form.config, slip } })}
      />
      <SettingRow label={<span aria-live="polite">{error ?? watchStatus(saved, now)}</span>} muted>
        {saved && (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={!saved.enabled || checking} onClick={check}>
              {checking ? "Checking…" : "Check now"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_AUTOMATION_EVENT, { detail: { automationId: saved.id } }))}>
              Open in Automations
            </Button>
          </div>
        )}
      </SettingRow>
    </SettingsSection>
  );
}
