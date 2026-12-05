"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarCheck2,
  CalendarClock,
  Compass,
  FolderGit2,
  GitPullRequest,
  Loader2,
  Plus,
  SlidersHorizontal,
  CircleX,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  EmptyState,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Pill,
  ResourceMenu,
  ResourceSearch,
  ResourceToolbar,
  SkeletonRows,
  Switch,
  type MetaItem,
} from "@/components/resource/resource-kit";
import { GitHubMark, SlackMark } from "@/components/icons/ServiceMarks";

import type { AgentPreset, Automation, AutomationClient, AutomationDraft, AutomationRun } from "../services/automation-api";
import {
  applyListView,
  DEFAULT_SORT,
  lastRunOf,
  pulseOf,
  rowNext,
  runTally,
  triggerOf,
  upNext,
  type PulseBeat,
  type ListView,
  type SortBy,
  type TriggerKind,
} from "../services/automation-list";
import { formatWhen } from "../services/format";
import { Recipe } from "./Recipe";
import { useSlackChannelNames } from "../hooks/useSlackChannelNames";

export function TriggerIcon({ kind, size = 16 }: { kind: TriggerKind; size?: number }) {
  if (kind === "schedule") return <CalendarClock size={size} strokeWidth={1.75} aria-hidden />;
  if (kind === "slack") return <SlackMark size={size - 2} />;
  if (kind === "github") return <GitHubMark size={size - 2} />;
  return <GitPullRequest size={size} strokeWidth={1.75} aria-hidden />;
}

/** From this many automations on, the Dock's list offers search: a long list is found, not scrolled. */
export const FILTER_FROM = 8;
/** Where an automation looks: its repositories, or the account it acts as. */
export function scopeOf(a: Automation): string | null {
  const repos = a.config?.repos ?? a.prompt?.repos ?? [];
  if (repos.length) {
    const shown = repos.map((r) => (r.endsWith("/*") ? r.slice(0, -2) : r));
    return shown.length > 2 ? `${shown.slice(0, 2).join(", ")} +${shown.length - 2}` : shown.join(", ");
  }
  return a.config?.account ?? a.prompt?.account ?? null;
}

export function metaOf(a: Automation, size = 13): MetaItem[] {
  const trigger = triggerOf(a);
  const items: MetaItem[] = [];
  const scope = scopeOf(a);
  if (scope) items.push({ icon: <FolderGit2 size={size} aria-hidden />, text: scope, title: "Repositories" });
  items.push({
    icon: <CalendarClock size={size} aria-hidden />,
    text: trigger.label,
    title: a.schedule ? `${a.schedule.cron} · ${a.schedule.timezone}` : undefined,
  });
  if (a.nextRunMs) items.push({ icon: <CalendarCheck2 size={size} aria-hidden />, text: `Next ${formatWhen(a.nextRunMs)}` });
  return items;
}

const STATUS_OPTIONS: { id: "on" | "off"; label: string }[] = [
  { id: "on", label: "On" },
  { id: "off", label: "Off" },
];
const TRIGGER_OPTIONS: { id: TriggerKind; label: string }[] = [
  { id: "schedule", label: "Schedule" },
  { id: "slack", label: "Slack" },
  { id: "github", label: "GitHub" },
  { id: "manual", label: "On demand" },
];
const SORT_OPTIONS: { id: SortBy; label: string }[] = [
  { id: "created", label: "Date created" },
  { id: "name", label: "Name" },
  { id: "next", label: "Next run" },
];

function flip<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function InstalledTab({
  automations,
  runs,
  drafts,
  loaded,
  client,
  onOpen,
  onBrowse,
  onDescribe,
  presets = [],
  quiet = false,
}: {
  /**
   * The Dock (`.pen` 16c v2): one line per automation — name, then what it does next — with its
   * switch; off ones dimmed below a rule; no search or filters until there are enough to need them.
   */
  quiet?: boolean;
  automations: Automation[];
  runs: AutomationRun[];
  drafts: AutomationDraft[];
  loaded: boolean;
  client: AutomationClient;
  onOpen: (id: string) => void;
  onBrowse: () => void;
  onDescribe: () => void;
  /** Agent presets, to name each card's agent in its sentence. */
  presets?: AgentPreset[];
}) {
  const [view, setView] = useState<Required<Pick<ListView, "query" | "status" | "triggers" | "sort">>>({
    query: "",
    status: [],
    triggers: [],
    sort: DEFAULT_SORT,
  });
  const [toggleError, setToggleError] = useState<string | null>(null);
  const shown = useMemo(() => applyListView(automations, view), [automations, view]);
  const filtering = view.status.length + view.triggers.length > 0;
  const channels = useSlackChannelNames(
    client,
    automations.some((a) => a.triggerKind === "slack" || Boolean(a.prompt?.slackChannel)),
  );
  const now = useNow();
  const tools = !quiet || automations.length >= FILTER_FROM;

  const pickSort = (by: SortBy) =>
    setView((v) => ({
      ...v,
      sort: v.sort.by === by ? { by, dir: v.sort.dir === "asc" ? "desc" : "asc" } : { by, dir: by === "created" ? "desc" : "asc" },
    }));

  if (!loaded) return <SkeletonRows label="Loading automations" />;

  if (automations.length === 0) {
    return (
      <EmptyState
        action={
          <span className="au-draft-actions">
            <button type="button" className="rs-button" onClick={onBrowse}>
              Browse examples
            </button>
            <button type="button" className="rs-button rs-button--primary" onClick={onDescribe}>
              Describe one
            </button>
          </span>
        }
      >
        <strong>No automations yet</strong>
        Tell an agent what should happen on its own, like a morning PR brief or reviews for PRs asked for in Slack. Lotus saves it switched off until you check
        it.
      </EmptyState>
    );
  }

  const toggle = (a: Automation) => (on: boolean) => {
    setToggleError(null);
    client.setEnabled(a.id, on).catch((e: unknown) => setToggleError(`Could not turn ${on ? "on" : "off"} “${a.name}”: ${String(e)}`));
  };

  return (
    <>
      {tools ? (
        <ResourceToolbar>
          <ResourceSearch value={view.query} onChange={(query) => setView((v) => ({ ...v, query }))} placeholder="Search automations" />
          <ResourceMenu label="Filter" active={filtering} trigger={<SlidersHorizontal size={15} aria-hidden />}>
            <MenuLabel>Status</MenuLabel>
            {STATUS_OPTIONS.map((o) => (
              <MenuItem key={o.id} keepOpen checked={view.status.includes(o.id)} onSelect={() => setView((v) => ({ ...v, status: flip(v.status, o.id) }))}>
                {o.label}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuLabel>Trigger</MenuLabel>
            {TRIGGER_OPTIONS.map((o) => (
              <MenuItem
                key={o.id}
                keepOpen
                checked={view.triggers.includes(o.id)}
                onSelect={() => setView((v) => ({ ...v, triggers: flip(v.triggers, o.id) }))}
              >
                {o.label}
              </MenuItem>
            ))}
            {filtering ? (
              <>
                <MenuSeparator />
                <MenuItem onSelect={() => setView((v) => ({ ...v, status: [], triggers: [] }))}>Clear filters</MenuItem>
              </>
            ) : null}
          </ResourceMenu>
          <ResourceMenu label="Sort" trigger={<ArrowUpDown size={15} aria-hidden />}>
            <MenuLabel>Sort by</MenuLabel>
            {SORT_OPTIONS.map((o) => (
              <MenuItem
                key={o.id}
                keepOpen
                icon={view.sort.by === o.id ? view.sort.dir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} /> : <span />}
                onSelect={() => pickSort(o.id)}
              >
                {o.label}
              </MenuItem>
            ))}
          </ResourceMenu>
        </ResourceToolbar>
      ) : null}

      {toggleError ? (
        <p className="au-error" role="alert">
          {toggleError}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState
          action={
            <button type="button" className="rs-button" onClick={() => setView((v) => ({ ...v, query: "", status: [], triggers: [] }))}>
              Clear search and filters
            </button>
          }
        >
          {view.query.trim() ? `No automations match “${view.query.trim()}”${filtering ? " with these filters" : ""}.` : "No automations match these filters."}
        </EmptyState>
      ) : quiet ? (
        <>
          <ul className="au-arows" aria-label="Automations">
            {shown.map((a, i) => (
              <QuietAutomationRow
                key={a.id}
                automation={a}
                firstOff={!a.enabled && (i === 0 || shown[i - 1].enabled)}
                next={rowNext(a, { lastRun: lastRunOf(a, runs), channelName: (id) => channels.get(id) })}
                pending={drafts.filter((d) => d.automationId === a.id && d.status === "pending").length}
                onOpen={() => onOpen(a.id)}
                onToggle={toggle(a)}
              />
            ))}
          </ul>
          <button type="button" className="au-arows-browse" onClick={onBrowse}>
            <Compass size={13} strokeWidth={1.75} aria-hidden />
            Browse examples
          </button>
        </>
      ) : (
        <>
          <UpNext automations={automations} now={now} onOpen={onOpen} />
          <ul className="au-cards" aria-label="Automations">
            {shown.map((a) => (
              <AutomationCard
                key={a.id}
                automation={a}
                runs={runs}
                presets={presets}
                now={now}
                channelName={(id) => channels.get(id) ?? id}
                pending={drafts.filter((d) => d.automationId === a.id && d.status === "pending").length}
                onOpen={() => onOpen(a.id)}
                onToggle={toggle(a)}
              />
            ))}
            {filtering || view.query.trim() ? null : (
              <li className="au-card au-card--new" aria-label="New automation">
                <button type="button" className="au-card-newbtn" onClick={onDescribe}>
                  <span className="au-card-newhead">
                    <Plus size={15} strokeWidth={1.75} aria-hidden />
                    New automation
                  </span>
                  <span className="au-card-newsub">Say what should happen on its own.</span>
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </>
  );
}

/** The current time, moved on each minute: what "next" and "Up next" are measured from. */
function useNow(step = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), step);
    return () => clearInterval(timer);
  }, [step]);
  return now;
}

const BEAT_WORD: Record<PulseBeat, string> = {
  made: "made something",
  quiet: "nothing to do",
  asked: "asked you",
  failed: "failed",
  running: "running",
  none: "no run",
};

/** The last runs as bars: tall made something, short had nothing to do, red failed, amber runs now. */
export function Pulse({ beats }: { beats: PulseBeat[] }) {
  const ran = beats.filter((b) => b !== "none");
  const counts = (Object.keys(BEAT_WORD) as PulseBeat[])
    .filter((k) => k !== "none")
    .map((k) => [k, ran.filter((b) => b === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${BEAT_WORD[k]}`);
  const label = ran.length ? `Last ${ran.length} run${ran.length === 1 ? "" : "s"}: ${counts.join(", ")}` : "No runs yet";
  return (
    <span className="au-pulse" role="img" aria-label={label} title={label}>
      {beats.map((b, i) => (
        <i key={i} data-beat={b} />
      ))}
    </span>
  );
}

/**
 * The next day as a line: each automation that runs on its own sits where it will run, and Now
 * is the left edge. A dot opens its automation. Absent when nothing runs in the next day.
 */
function UpNext({ automations, now, onOpen }: { automations: Automation[]; now: number; onOpen: (id: string) => void }) {
  const coming = upNext(automations, now);
  if (coming.length === 0) return null;
  const span = UP_NEXT_MS;
  const at = (ms: number) => `${Math.min(100, Math.max(0, ((ms - now) / span) * 100)).toFixed(2)}%`;
  // Clock ticks every six hours, on the hour.
  const ticks: number[] = [];
  const first = new Date(now);
  first.setMinutes(0, 0, 0);
  first.setHours(Math.ceil((first.getHours() + 1) / 6) * 6);
  for (let t = first.getTime(); t < now + span; t += 6 * 3_600_000) ticks.push(t);
  // Two runs close together: the later label drops a line so they never overlap.
  const low = coming.reduce<{ flags: boolean[]; lastAt: number }>(
    (acc, a) => {
      const ms = a.nextRunMs ?? now;
      const isLow = ms - acc.lastAt < span * 0.09;
      return { flags: [...acc.flags, isLow], lastAt: isLow ? -Infinity : ms };
    },
    { flags: [], lastAt: -Infinity },
  ).flags;
  const head = coming[0];
  return (
    <section className="au-upnext" aria-label="Up next">
      <div className="au-upnext-head">
        <span className="au-upnext-title">Up next</span>
        <span className="au-upnext-sub">
          {head.name} {formatWhen(head.nextRunMs ?? now)}
          {coming.length > 1 ? ` · ${coming.length - 1} more in the next day` : ""}
        </span>
      </div>
      <div className="au-tline">
        <span className="au-tline-line" aria-hidden />
        <span className="au-tline-now" aria-hidden>
          <span>Now</span>
        </span>
        {ticks.map((t) => (
          <span key={t} className="au-tline-tick" style={{ left: at(t) }} aria-hidden>
            {String(new Date(t).getHours()).padStart(2, "0")}
          </span>
        ))}
        {coming.map((a, i) => {
          const ms = a.nextRunMs ?? now;
          return (
            <button
              key={a.id}
              type="button"
              className="au-tline-mark"
              data-low={low[i] || undefined}
              style={{ left: at(ms) }}
              aria-label={`${a.name}, ${formatWhen(ms)}`}
              onClick={() => onOpen(a.id)}
            >
              <i aria-hidden />
              <span>
                <b>{a.name}</b> {clock(ms)}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const UP_NEXT_MS = 24 * 3_600_000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * One automation as a card: what it is and when, what it does as a sentence, and how it has been
 * going (its pulse), with its switch. The name is the card's one button and covers the card.
 */
function AutomationCard({
  automation: a,
  runs,
  presets,
  now,
  channelName,
  pending,
  onOpen,
  onToggle,
}: {
  automation: Automation;
  runs: AutomationRun[];
  presets: AgentPreset[];
  now: number;
  channelName: (id: string) => string;
  pending: number;
  onOpen: () => void;
  onToggle: (on: boolean) => void;
}) {
  const trigger = triggerOf(a);
  const lastRun = lastRunOf(a, runs);
  const busy = lastRun?.status === "running" || lastRun?.status === "queued";
  const failed = lastRun?.status === "failed" || lastRun?.status === "interrupted";
  const tally = runTally(a, runs, now);
  const glyph = busy ? (
    <Loader2 size={16} className="rs-status rs-status--busy" aria-label="Running" />
  ) : failed ? (
    <CircleX size={16} className="rs-status rs-status--fail" aria-label="Last run failed" />
  ) : (
    <TriggerIcon kind={trigger.kind} />
  );
  return (
    <li className="au-card" aria-label={a.name} data-off={a.enabled ? undefined : "true"} data-tone={failed ? "fail" : busy ? "busy" : undefined}>
      <div className="au-card-top">
        <span className="au-card-glyph">{glyph}</span>
        <span className="au-card-id">
          <button type="button" className="au-card-open" onClick={onOpen}>
            {a.name}
          </button>
          <span className="au-card-when">
            <span>{trigger.label}</span>
            {a.enabled && a.nextRunMs ? <span> · next {formatWhen(a.nextRunMs)}</span> : null}
          </span>
        </span>
        {pending > 0 ? <Pill tone="accent">{pending} to review</Pill> : null}
      </div>
      <Recipe automation={a} presets={presets} channelName={channelName} />
      <div className="au-card-foot">
        <Pulse beats={pulseOf(a, runs)} />
        <span className="au-card-tally">
          {tally.runs === 0
            ? "No runs in 30 days"
            : `${tally.runs} run${tally.runs === 1 ? "" : "s"} · 30 days${tally.failed ? ` · ${tally.failed} failed` : ""}`}
        </span>
        <span className="au-card-sp" />
        {!a.enabled && failed ? <Pill tone="danger">Paused after failures</Pill> : null}
        <Switch checked={a.enabled} onChange={onToggle} label={a.enabled ? `Turn off ${a.name}` : `Turn on ${a.name}`} />
      </div>
    </li>
  );
}

function QuietAutomationRow({
  automation: a,
  firstOff,
  next,
  pending,
  onOpen,
  onToggle,
}: {
  automation: Automation;
  firstOff: boolean;
  next: ReturnType<typeof rowNext>;
  pending: number;
  onOpen: () => void;
  onToggle: (on: boolean) => void;
}) {
  const subId = `au-arow-${a.id}`;
  return (
    <li className="au-arow" data-off={a.enabled ? undefined : "true"} data-first-off={firstOff || undefined}>
      <button type="button" className="au-arow-open" aria-label={a.name} aria-describedby={subId} onClick={onOpen}>
        <span className="au-arow-name">{a.name}</span>
        <span className="au-arow-sub" id={subId}>
          {pending > 0 ? <span className="au-arow-wait">{`${pending} ${a.actionKind === "pr_review" ? "to review" : "waiting"}`} · </span> : null}
          <span className="au-arow-next" data-tone={next.tone}>
            {next.text}
          </span>
        </span>
      </button>
      <Switch checked={a.enabled} onChange={onToggle} label={a.enabled ? `Turn off ${a.name}` : `Turn on ${a.name}`} />
    </li>
  );
}
