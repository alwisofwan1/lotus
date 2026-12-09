"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingSelectRow } from "../components/SettingSelectRow";
import { SettingRow } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";
import { SettingToggleRow } from "../components/SettingToggleRow";
import {
  DEFAULT_MORNING,
  EVERY_DAY,
  MORNING_TIMES,
  OPEN_AUTOMATION_EVENT,
  WEEKDAYS,
  getMorningSummary,
  morningStatus,
  runMorningSummaryNow,
  saveMorningSummary,
  type MorningSummary,
  type MorningSummaryForm,
} from "../services/morning-summary";

const formOf = (s: MorningSummary): MorningSummaryForm => ({ enabled: s.enabled, days: s.days, time: s.time, prs: s.prs, chats: s.chats, tasks: s.tasks });

/**
 * Settings › LotusBot › Morning summary (#388, mockups/lotusbot-morning-summary.html): one switch
 * makes (or turns on) an ordinary Automation that posts a brief into LotusBot's chat. It stays in
 * Automations with its runs; this is just the short way to it.
 */
export function LotusBotMorningSection() {
  const [saved, setSaved] = useState<MorningSummary | null>(null);
  const [form, setForm] = useState<MorningSummaryForm>(DEFAULT_MORNING);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    getMorningSummary().then(
      (s) => {
        if (!live || !s) return;
        setSaved(s);
        setForm(formOf(s));
      },
      (e) => live && setError(String(e)),
    );
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      live = false;
      window.clearInterval(tick);
    };
  }, []);

  const save = useCallback(
    (patch: Partial<MorningSummaryForm>) => {
      const next = { ...form, ...patch };
      setForm(next);
      setError(null);
      // Nothing is made until the user first turns it on.
      if (!saved && !next.enabled) return;
      saveMorningSummary(next).then(
        (s) => {
          setSaved(s);
          setNow(Date.now());
        },
        (e) => setError(String(e)),
      );
    },
    [form, saved],
  );

  const everyDay = form.days.length === 7;
  const off = !form.enabled;
  return (
    <SettingsSection label="Morning summary" description="LotusBot posts what needs you into its chat. A morning with nothing new posts nothing and costs nothing.">
      <SettingToggleRow title="Post a morning summary" checked={form.enabled} onChange={(enabled) => save({ enabled })} />
      <SettingRow label="Days" muted={off}>
        <div className="ui-seg" role="group" aria-label="Morning summary days">
          <button type="button" className="ui-seg-btn" aria-pressed={!everyDay} disabled={off} onClick={() => save({ days: WEEKDAYS })}>
            Weekdays
          </button>
          <button type="button" className="ui-seg-btn" aria-pressed={everyDay} disabled={off} onClick={() => save({ days: EVERY_DAY })}>
            Every day
          </button>
        </div>
      </SettingRow>
      <SettingSelectRow
        title="Time"
        selectLabel="Morning summary time"
        options={(MORNING_TIMES.includes(form.time) ? MORNING_TIMES : [...MORNING_TIMES, form.time].sort()).map((t) => ({ value: t, label: t }))}
        value={form.time}
        disabled={off}
        onChange={(time) => save({ time })}
      />
      <SettingToggleRow title="PRs waiting for your review" description="From every gh account you are signed in to." checked={form.prs} disabled={off} onChange={(prs) => save({ prs })} />
      <SettingToggleRow title="Agents waiting for you" checked={form.chats} disabled={off} onChange={(chats) => save({ chats })} />
      <SettingToggleRow title="Tasks in review" checked={form.tasks} disabled={off} onChange={(tasks) => save({ tasks })} />
      <SettingRow label={<span aria-live="polite">{error ? `Not saved: ${error}` : morningStatus(saved, now)}</span>} muted>
        {saved && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!saved.enabled}
              onClick={() => runMorningSummaryNow(saved.id).then(() => getMorningSummary().then((s) => s && setSaved(s)), (e) => setError(String(e)))}
            >
              Run now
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
