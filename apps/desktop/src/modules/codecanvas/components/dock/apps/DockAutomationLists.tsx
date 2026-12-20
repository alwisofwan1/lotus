"use client";
import { CalendarClock, CircleDot, GitPullRequest, MessageCircleQuestion, Plus, Zap } from "lucide-react";

import { Switch } from "@/components/resource/resource-kit";
import {
  NeedsAttention,
  relativeDay,
  rowNext,
  RunningLine,
  TriggerIcon,
  triggerOf,
  formatShortWhen,
  lastRunOf,
  type Automation,
  type AutomationClient,
  type AutomationDraft,
  type AutomationProject,
  type AutomationRun,
  type WaitingElsewhere,
} from "@/modules/automation";

import { DockEmpty, DockGroup, DockRow } from "../DockList";
import { WaitingCard } from "./DockAutomationCards";
import { byDay, type DoneItem } from "./dock-automation-model";

/** Shared by the three lists: names and the one way to open each kind of thing. */
export interface ListContext {
  client: AutomationClient;
  automationName: (id: string) => string | undefined;
  channelName: (id: string) => string;
  now: number;
  onOpenAutomation: (id: string) => void;
  onOpenDone: (key: string) => void;
}

const DONE_ICON = { sent: GitPullRequest, answered: MessageCircleQuestion, delivered: CalendarClock } as const;

function DoneRow({ done, ctx, selected }: { done: DoneItem; ctx: ListContext; selected: boolean }) {
  const Icon = DONE_ICON[done.kind];
  const name = ctx.automationName(done.item.automationId);
  return (
    <DockRow
      lead={<Icon size={15} strokeWidth={1.8} aria-hidden />}
      title={done.title}
      meta={
        <>
          {name ? <span>{name}</span> : null}
          {name ? <span aria-hidden>·</span> : null}
          <span>{done.line}</span>
        </>
      }
      side={<time dateTime={new Date(done.atMs).toISOString()}>{formatShortWhen(done.atMs, ctx.now)}</time>}
      selected={selected}
      onOpen={() => ctx.onOpenDone(done.key)}
    />
  );
}

/** Notices above every list: a failed load with Retry. */
export function LoadError({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (!error) return null;
  return (
    <p className="dock-au-error" role="alert">
      Could not load automations: {error}{" "}
      <button type="button" className="dock-au-link" onClick={onRetry}>
        Retry
      </button>
    </p>
  );
}

export function TodayList({
  ctx,
  loaded,
  hasAutomations,
  runs,
  automations,
  projects,
  waiting,
  newer,
  edits,
  elsewhere,
  attention,
  upNext,
  doneToday,
  openKey,
  onOpenWaiting,
  onNew,
}: {
  ctx: ListContext;
  loaded: boolean;
  hasAutomations: boolean;
  runs: AutomationRun[];
  automations: Automation[];
  projects: AutomationProject[];
  waiting: AutomationDraft[];
  newer: ReadonlyMap<string, number>;
  edits: Readonly<Record<string, string>>;
  elsewhere: readonly WaitingElsewhere[];
  attention: { automation: Automation; run: AutomationRun }[];
  upNext: Automation[];
  doneToday: DoneItem[];
  /** The open item's key, so its row stays marked under the detail. */
  openKey: string | null;
  onOpenWaiting: (id: string) => void;
  onNew: () => void;
}) {
  if (!loaded) return <DockEmpty title="Loading automations" />;
  const needs = elsewhere.length + waiting.length;
  const nothing = needs === 0 && attention.length === 0 && upNext.length === 0 && doneToday.length === 0;
  return (
    <>
      <div className="dock-au-live">
        <RunningLine runs={runs} automations={automations} client={ctx.client} projects={projects} />
      </div>
      <div className="dock-au-attention">
        <NeedsAttention items={attention} client={ctx.client} onOpenAutomation={ctx.onOpenAutomation} />
      </div>
      {needs > 0 ? (
        <DockGroup title="Needs you" count={needs}>
          {elsewhere.map((item) => (
            <DockRow
              key={item.id}
              lead={<CircleDot size={14} strokeWidth={2} aria-hidden />}
              title={item.title}
              meta={
                <>
                  <span className="dock-au-source">{item.source}</span>
                  {item.line ? <span aria-hidden>·</span> : null}
                  {item.line ? <span>{item.line}</span> : null}
                </>
              }
              onOpen={item.onOpen}
            />
          ))}
          {waiting.map((item) => (
            <WaitingCard
              key={item.id}
              item={item}
              client={ctx.client}
              automationName={ctx.automationName(item.automationId)}
              channelName={ctx.channelName}
              older={newer.has(item.id)}
              editedText={edits[item.id]}
              selected={openKey === `waiting:${item.id}`}
              onOpen={() => onOpenWaiting(item.id)}
            />
          ))}
        </DockGroup>
      ) : null}
      {upNext.length > 0 ? (
        <DockGroup title="Up next" count={upNext.length}>
          {upNext.map((a) => (
            <AutomationRow key={a.id} automation={a} ctx={ctx} runs={runs} selected={openKey === `automation:${a.id}`} when />
          ))}
        </DockGroup>
      ) : null}
      {doneToday.length > 0 ? (
        <DockGroup title="Done today" count={doneToday.length}>
          {doneToday.map((done) => (
            <DoneRow key={done.key} done={done} ctx={ctx} selected={openKey === done.key} />
          ))}
        </DockGroup>
      ) : null}
      {nothing ? (
        hasAutomations ? (
          <DockEmpty icon={<Zap size={22} strokeWidth={1.6} />} title="Nothing waiting" hint="Review drafts and channel posts stop here until you press Send. Nothing goes to other people on its own." />
        ) : (
          <NoAutomations onNew={onNew} />
        )
      ) : null}
    </>
  );
}

function NoAutomations({ onNew }: { onNew: () => void }) {
  return (
    <DockEmpty
      icon={<Zap size={22} strokeWidth={1.6} />}
      title="No automations yet"
      hint="Say what should happen on its own, like a morning PR brief. Nothing is saved or switched on until you press Turn on or Save, keep off."
      action={
        <button type="button" className="dock-au-btn" data-go onClick={onNew}>
          <Plus size={13} aria-hidden /> New automation
        </button>
      }
    />
  );
}

/**
 * One automation: what starts it, what it does next (a pause after failures in red), and its
 * switch, always in reach. Up next shows when it runs instead of the switch.
 */
function AutomationRow({
  automation: a,
  ctx,
  runs,
  selected,
  pending = 0,
  when = false,
  onToggle,
}: {
  automation: Automation;
  ctx: ListContext;
  runs: AutomationRun[];
  selected: boolean;
  pending?: number;
  when?: boolean;
  onToggle?: (on: boolean) => void;
}) {
  const next = rowNext(a, { lastRun: lastRunOf(a, runs), channelName: ctx.channelName, now: ctx.now });
  return (
    <DockRow
      lead={<TriggerIcon kind={triggerOf(a).kind} size={15} />}
      title={a.name}
      meta={
        <>
          {pending > 0 ? <span className="dock-au-pending">{`${pending} ${a.actionKind === "pr_review" ? "to review" : "waiting"}`}</span> : null}
          {pending > 0 ? <span aria-hidden>·</span> : null}
          <span className="dock-au-next" data-tone={next.tone}>
            {next.text}
          </span>
        </>
      }
      side={when && a.nextRunMs ? <span className="dock-au-pill">{relativeDay(a.nextRunMs, ctx.now)}</span> : undefined}
      hoverActions={onToggle ? <Switch checked={a.enabled} onChange={onToggle} label={a.enabled ? `Turn off ${a.name}` : `Turn on ${a.name}`} /> : undefined}
      selected={selected}
      onOpen={() => ctx.onOpenAutomation(a.id)}
    />
  );
}

export function AllList({
  ctx,
  loaded,
  total,
  shown,
  runs,
  pending,
  filtering,
  toggleError,
  openKey,
  onToggle,
  onClear,
  onNew,
}: {
  ctx: ListContext;
  loaded: boolean;
  /** Automations in the scope, before search and filters. */
  total: number;
  shown: Automation[];
  runs: AutomationRun[];
  pending: ReadonlyMap<string, number>;
  filtering: boolean;
  toggleError: string | null;
  openKey: string | null;
  onToggle: (a: Automation, on: boolean) => void;
  onClear: () => void;
  onNew: () => void;
}) {
  if (!loaded) return <DockEmpty title="Loading automations" />;
  if (total === 0) return <NoAutomations onNew={onNew} />;
  const on = shown.filter((a) => a.enabled);
  const off = shown.filter((a) => !a.enabled);
  const row = (a: Automation) => (
    <AutomationRow
      key={a.id}
      automation={a}
      ctx={ctx}
      runs={runs}
      pending={pending.get(a.id) ?? 0}
      selected={openKey === `automation:${a.id}`}
      onToggle={(next) => onToggle(a, next)}
    />
  );
  return (
    <div className="dock-au-all">
      {toggleError ? (
        <p className="dock-au-error" role="alert">
          {toggleError}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <DockEmpty
          title={filtering ? "No automations match" : "Nothing here"}
          action={
            <button type="button" className="dock-au-btn" onClick={onClear}>
              Clear search and filters
            </button>
          }
        />
      ) : null}
      {on.length > 0 ? <DockGroup title="On" count={on.length}>{on.map(row)}</DockGroup> : null}
      {off.length > 0 ? <DockGroup title="Off" count={off.length}>{off.map(row)}</DockGroup> : null}
    </div>
  );
}

export function HistoryList({
  ctx,
  loaded,
  items,
  searching,
  openKey,
}: {
  ctx: ListContext;
  loaded: boolean;
  items: DoneItem[];
  searching: boolean;
  openKey: string | null;
}) {
  if (!loaded) return <DockEmpty title="Loading history" />;
  if (items.length === 0) {
    return searching ? (
      <DockEmpty title="Nothing matches" />
    ) : (
      <DockEmpty title="Nothing finished yet" hint="Reviews you sent, answered questions and delivered results are kept here." />
    );
  }
  return (
    <>
      {byDay(items, ctx.now).map(({ day, items: dayItems }) => (
        <DockGroup key={day} title={day} count={dayItems.length}>
          {dayItems.map((done) => (
            <DoneRow key={done.key} done={done} ctx={ctx} selected={openKey === done.key} />
          ))}
        </DockGroup>
      ))}
    </>
  );
}
