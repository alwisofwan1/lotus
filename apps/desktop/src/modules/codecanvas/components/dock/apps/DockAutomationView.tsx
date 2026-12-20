"use client";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowUpDown, Folder, Plus, SlidersHorizontal, Zap } from "lucide-react";

import { MenuItem, MenuLabel, MenuSeparator, ResourceMenu } from "@/components/resource/resource-kit";
import {
  agentPromptFor,
  applyListView,
  BuildAutomation,
  DockAutomation,
  needsAttention,
  newerRuns,
  OutboxToast,
  pendingByAutomation,
  PrReviewForm,
  ScheduledPromptForm,
  upNext,
  useAutomation,
  useSlackChannelNames,
  useSlackUserNames,
  waitingItems,
  waitingRequests,
  type Automation,
  type AutomationClient,
  type AutomationProject,
  type OpenAskRequest,
  type Subscribe,
  type TriggerKind,
  type WaitingElsewhere,
} from "@/modules/automation";

import "@/styles/automation.css";

import { DockAppFrame, DockPrimaryButton, DockSeg, DockStatus, type DockDetail } from "../DockAppFrame";
import { DockFind } from "../DockFind";
import { focusFirstDockRow } from "../DockList";
import { DockScope } from "../DockScope";
import { DetailKeys, DoneReader, WaitingReader } from "./DockAutomationDetail";
import { AllList, HistoryList, LoadError, TodayList, type ListContext } from "./DockAutomationLists";
import { ALL_SCOPE, doneItems, inScope, isToday, matchesDone, scoped, statusLine, type AutomationTab } from "./dock-automation-model";

/**
 * Automation in the Dock, in the one Dock frame (mockups/dock-redesign.html, option A): Today /
 * All / History in the app bar with New, a scope per project, lists of rows, and one item at a
 * time in the detail. Waiting asks and drafts are cards in Today's list with their quick actions.
 *
 * Every card, page and rule is the automation module's (`@/modules/automation`); this file only
 * places them. The client and change feed are the Dock's own (useCanvasDock), as before.
 */
export interface DockAutomationViewProps {
  client: AutomationClient;
  subscribe: Subscribe;
  /** The window's workspaces: the scope switch and the projects an automation can run in. */
  projects?: AutomationProject[];
  /** The builder's "Open in an agent pane instead"; absent when there is nowhere to open one. */
  onCreateWithAgent?: (prompt: string) => Promise<string | null>;
  /** An Ask a notification pointed to; `seq` changes for each request. */
  openAsk?: OpenAskRequest | null;
  /** Other work that waits for the user (agents, Factory runs), listed first under Needs you. */
  waitingElsewhere?: WaitingElsewhere[];
}

/**
 * What the detail shows. `seen`: it was in the lists once, so leaving them (sent, discarded,
 * deleted elsewhere) closes the detail; until then it may simply not be loaded yet (a notification's
 * Ask, an automation saved a moment ago).
 */
type Open =
  | { kind: "waiting"; id: string; seen?: boolean }
  | { kind: "done"; key: string }
  | { kind: "automation"; id: string; seen?: boolean }
  | { kind: "new" }
  | { kind: "form"; form: "agent_prompt" | "pr_review" };

const TABS = [
  { value: "today", label: "Today" },
  { value: "all", label: "All" },
  { value: "history", label: "History" },
] as const;
const TAB_KEYS: Record<string, AutomationTab> = { "1": "today", "2": "all", "3": "history" };
const TRIGGERS: { id: TriggerKind; label: string }[] = [
  { id: "schedule", label: "Schedule" },
  { id: "slack", label: "Slack" },
  { id: "github", label: "GitHub" },
  { id: "manual", label: "On demand" },
];
const SORTS = [
  { id: "created", label: "Date created" },
  { id: "name", label: "Name" },
  { id: "next", label: "Next run" },
] as const;
type Sort = { by: (typeof SORTS)[number]["id"]; dir: "asc" | "desc" };

const openKeyOf = (open: Open | null): string | null =>
  !open ? null : open.kind === "waiting" ? `waiting:${open.id}` : open.kind === "done" ? open.key : open.kind === "automation" ? `automation:${open.id}` : open.kind;

export function DockAutomationView({ client, subscribe, projects = [], onCreateWithAgent, openAsk = null, waitingElsewhere = [] }: DockAutomationViewProps) {
  const state = useAutomation(client, subscribe);
  const [tab, setTab] = useState<AutomationTab>("today");
  const [scope, setScope] = useState<string>(ALL_SCOPE);
  const [query, setQuery] = useState("");
  const [triggers, setTriggers] = useState<TriggerKind[]>([]);
  const [sort, setSort] = useState<Sort>({ by: "created", dir: "desc" });
  const [toggleError, setToggleError] = useState<string | null>(null);
  /** Result edits, kept while another item is open (as the full surface's Inbox keeps them). */
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  const now = useNow();

  // A notification's Ask opens on Today: on arrival, and again for each new request.
  const [open, setOpen] = useState<Open | null>(() => (openAsk ? { kind: "waiting", id: openAsk.id } : null));
  const askSeq = openAsk?.seq;
  const [shownSeq, setShownSeq] = useState(askSeq);
  if (askSeq !== shownSeq) {
    setShownSeq(askSeq);
    if (openAsk) {
      setTab("today");
      setOpen({ kind: "waiting", id: openAsk.id });
    }
  }

  // A scope that names a project no longer open falls back to All.
  const scopeId = scope === ALL_SCOPE || projects.some((p) => p.id === scope) ? scope : ALL_SCOPE;
  const inScopeAutomations = useMemo(() => scoped(state.automations, scopeId), [state.automations, scopeId]);
  const ids = useMemo(() => (scopeId === ALL_SCOPE ? null : new Set(inScopeAutomations.map((a) => a.id))), [scopeId, inScopeAutomations]);

  // One reading of "waiting" (services/inbox-model), then the scope.
  const waitingAll = waitingItems(state.drafts, state.results);
  const waiting = inScope(waitingAll, ids);
  const newer = newerRuns(waitingAll);
  const attention = inScope(
    needsAttention(state.automations, state.runs).map((x) => ({ ...x, automationId: x.automation.id })),
    ids,
  );
  const elsewhere = scopeId === ALL_SCOPE ? waitingElsewhere : [];
  const done = inScope(doneItems(state, waitingAll).map((d) => ({ ...d, automationId: d.item.automationId })), ids);

  const fromSlack = waitingAll.some((d) => d.slack || d.result?.channel) || state.sent.some((d) => d.slack) || state.automations.some((a) => a.triggerKind === "slack" || Boolean(a.prompt?.slackChannel));
  const channels = useSlackChannelNames(client, fromSlack);
  const users = useSlackUserNames(client, waitingAll.flatMap((d) => (d.slack?.requester ? [d.slack.requester] : [])));
  const channelName = (id: string) => channels.get(id) ?? id;
  const automationOf = (id: string) => state.automations.find((a) => a.id === id);

  const go = (next: AutomationTab) => {
    setTab(next);
    setQuery("");
    setOpen(null);
  };
  const back = () => setOpen(null);
  const openAutomation = (id: string) => setOpen({ kind: "automation", id });

  // The open item left the lists (sent, discarded, deleted elsewhere): back to the list, which
  // says what is left. Adjusted while rendering, as the full surface does for an Ask request.
  const present =
    open?.kind === "waiting"
      ? waitingAll.some((d) => d.id === open.id)
      : open?.kind === "automation"
        ? state.automations.some((a) => a.id === open.id)
        : open?.kind === "done"
          ? done.some((d) => d.key === open.key)
          : true;
  const gone = state.loaded && !present && (open?.kind === "done" || ((open?.kind === "waiting" || open?.kind === "automation") && Boolean(open.seen)));
  if (gone) setOpen(null);
  else if (present && (open?.kind === "waiting" || open?.kind === "automation") && !open.seen) setOpen({ ...open, seen: true });

  const ctx: ListContext = {
    client,
    automationName: (id) => automationOf(id)?.name,
    channelName,
    now,
    onOpenAutomation: openAutomation,
    onOpenDone: (key) => setOpen({ kind: "done", key }),
  };
  const openKey = openKeyOf(open);

  const toggle = (a: Automation, on: boolean) => {
    setToggleError(null);
    client.setEnabled(a.id, on).catch((e: unknown) => setToggleError(`Could not turn ${on ? "on" : "off"} “${a.name}”: ${String(e)}`));
  };

  const list = () => {
    if (tab === "all") {
      const shown = applyListView(inScopeAutomations, { query, triggers, sort });
      return (
        <AllList
          ctx={ctx}
          loaded={state.loaded}
          total={inScopeAutomations.length}
          shown={shown}
          runs={state.runs}
          pending={pendingByAutomation(waitingAll)}
          filtering={triggers.length > 0 || Boolean(query.trim())}
          toggleError={toggleError}
          openKey={openKey}
          onToggle={toggle}
          onClear={() => {
            setQuery("");
            setTriggers([]);
          }}
          onNew={() => setOpen({ kind: "new" })}
        />
      );
    }
    if (tab === "history") {
      const items = done.filter((d) => matchesDone(d, query, automationOf(d.item.automationId)?.name));
      return <HistoryList ctx={ctx} loaded={state.loaded} items={items} searching={Boolean(query.trim())} openKey={openKey} />;
    }
    return (
      <TodayList
        ctx={ctx}
        loaded={state.loaded}
        hasAutomations={inScopeAutomations.length > 0}
        runs={state.runs}
        automations={state.automations}
        projects={projects}
        waiting={waiting}
        newer={newer}
        edits={edits}
        elsewhere={elsewhere}
        attention={attention}
        upNext={upNext(inScopeAutomations, now)}
        doneToday={done.filter((d) => isToday(d.atMs, now))}
        openKey={openKey}
        onOpenWaiting={(id) => setOpen({ kind: "waiting", id })}
        onNew={() => setOpen({ kind: "new" })}
      />
    );
  };

  const detail = ((): DockDetail | null => {
    if (!open || gone) return null;
    const openOwner = (automationId: string) =>
      automationOf(automationId) ? (
        <button type="button" className="dock-au-icon" aria-label="Open automation" title="Open automation" onClick={() => openAutomation(automationId)}>
          <Zap size={15} strokeWidth={1.8} aria-hidden />
        </button>
      ) : undefined;
    if (open.kind === "waiting") {
      const item = waitingAll.find((d) => d.id === open.id);
      if (!item) return { key: openKey ?? "waiting", onBack: back, content: <p className="dock-au-note">{state.loaded ? "This item no longer waits for you." : "Loading…"}</p> };
      const request = waitingRequests(waitingAll).find((r) => r.key && r.items.includes(item));
      const owner = automationOf(item.automationId);
      return {
        key: `waiting:${item.id}`,
        onBack: back,
        actions: openOwner(item.automationId),
        content: (
          <DetailKeys>
            <WaitingReader
              item={item}
              siblings={request?.items ?? []}
              client={client}
              runs={state.runs}
              automationName={owner?.name}
              account={owner?.config?.account}
              channels={channels}
              users={users}
              newerAtMs={newer.get(item.id)}
              editedText={edits[item.id]}
              onTextChange={(text) => setEdits((prev) => ({ ...prev, [item.id]: text }))}
              onOpenSibling={(id) => setOpen({ kind: "waiting", id })}
            />
          </DetailKeys>
        ),
      };
    }
    if (open.kind === "done") {
      const item = done.find((d) => d.key === open.key);
      if (!item) return null;
      return {
        key: open.key,
        onBack: back,
        actions: openOwner(item.item.automationId),
        content: (
          <DetailKeys>
            <DoneReader done={item} client={client} runs={state.runs} channelName={channelName} />
          </DetailKeys>
        ),
      };
    }
    if (open.kind === "automation") {
      const a = automationOf(open.id);
      if (!a) return { key: openKey ?? "automation", onBack: back, content: <p className="dock-au-note">Loading automation…</p> };
      return {
        key: `automation:${a.id}`,
        onBack: back,
        actions: <span ref={setMenuSlot} className="dock-au-menu-slot" />,
        content: (
          <DetailKeys>
            <DockAutomation
              automation={a}
              runs={state.runs}
              drafts={state.drafts}
              results={state.results}
              presets={state.presets}
              client={client}
              projects={projects}
              accounts={state.ghAccounts}
              slackConnected={state.slack?.state === "connected" || state.slack?.state === "standby"}
              onBack={back}
              onDeleted={back}
              menuTarget={menuSlot}
            />
          </DetailKeys>
        ),
      };
    }
    if (open.kind === "new") {
      return {
        key: "new",
        onBack: back,
        content: (
          <DetailKeys>
            <div className="au-main-inner au-main-inner--page">
              <BuildAutomation
                client={client}
                presets={state.presets}
                accounts={state.ghAccounts}
                onClose={back}
                onOpenInPane={onCreateWithAgent ? (request) => onCreateWithAgent(agentPromptFor(request)) : undefined}
                onManual={(form) => setOpen({ kind: "form", form })}
                onSaved={(saved) => openAutomation(saved.id)}
              />
            </div>
          </DetailKeys>
        ),
      };
    }
    const prompt = open.form === "agent_prompt";
    const slackConnected = state.slack?.state === "connected" || state.slack?.state === "standby";
    return {
      key: `form:${open.form}`,
      onBack: back,
      content: (
        <DetailKeys>
          <div className="au-main-inner au-main-inner--form">
            <h1 className="au-page-title">{prompt ? "New scheduled prompt" : "New PR review"}</h1>
            {prompt ? (
              <ScheduledPromptForm client={client} presets={state.presets} accounts={state.ghAccounts} projects={projects} slackConnected={slackConnected} onSaved={(a) => openAutomation(a.id)} onCancel={back} />
            ) : (
              <PrReviewForm client={client} presets={state.presets} accounts={state.ghAccounts} projects={projects} onSaved={(a) => openAutomation(a.id)} onCancel={back} />
            )}
          </div>
        </DetailKeys>
      ),
    };
  })();

  const scopeLabel = scopeId === ALL_SCOPE ? "All automations" : (projects.find((p) => p.id === scopeId)?.name ?? "All automations");
  const scopeSwitch =
    projects.length > 0 ? (
      <DockScope
        label={scopeLabel}
        count={inScopeAutomations.length}
        selectedId={scopeId}
        sections={[
          { items: [{ id: ALL_SCOPE, label: "All automations", count: state.automations.length, icon: <Zap size={13} />, onSelect: () => setScope(ALL_SCOPE) }] },
          {
            title: "Projects",
            items: projects.map((p) => ({
              id: p.id,
              label: p.name,
              count: scoped(state.automations, p.id).length,
              icon: <Folder size={13} />,
              onSelect: () => setScope(p.id),
            })),
          },
        ]}
      />
    ) : undefined;

  const find =
    tab === "all" ? (
      <DockFind
        value={query}
        onChange={setQuery}
        placeholder="Search automations"
        chips={triggers.map((t) => ({ id: t, label: TRIGGERS.find((o) => o.id === t)?.label ?? t, onRemove: () => setTriggers((list) => list.filter((x) => x !== t)) }))}
        onArrowDown={() => focusFirstDockRow(document.activeElement)}
        trailing={
          <span className="dock-au-find-tools">
            <ResourceMenu label="Filter" active={triggers.length > 0} trigger={<SlidersHorizontal size={14} aria-hidden />}>
              <MenuLabel>Starts by</MenuLabel>
              {TRIGGERS.map((o) => (
                <MenuItem key={o.id} keepOpen checked={triggers.includes(o.id)} onSelect={() => setTriggers((list) => (list.includes(o.id) ? list.filter((x) => x !== o.id) : [...list, o.id]))}>
                  {o.label}
                </MenuItem>
              ))}
              {triggers.length > 0 ? (
                <>
                  <MenuSeparator />
                  <MenuItem onSelect={() => setTriggers([])}>Clear filters</MenuItem>
                </>
              ) : null}
            </ResourceMenu>
            <ResourceMenu label="Sort" trigger={<ArrowUpDown size={14} aria-hidden />}>
              <MenuLabel>Sort by</MenuLabel>
              {SORTS.map((o) => (
                <MenuItem
                  key={o.id}
                  keepOpen
                  checked={sort.by === o.id}
                  onSelect={() => setSort((s) => (s.by === o.id ? { by: o.id, dir: s.dir === "asc" ? "desc" : "asc" } : { by: o.id, dir: o.id === "created" ? "desc" : "asc" }))}
                >
                  {o.label}
                </MenuItem>
              ))}
            </ResourceMenu>
          </span>
        }
      />
    ) : tab === "history" ? (
      <DockFind value={query} onChange={setQuery} placeholder="Search history" onArrowDown={() => focusFirstDockRow(document.activeElement)} />
    ) : undefined;

  // 1 2 3 switch views while no text field has focus, as in the full surface.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = TAB_KEYS[event.key];
    if (!next || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return;
    event.preventDefault();
    go(next);
  };

  return (
    <div className="au-shell dock-au" data-variant="dock" onKeyDown={onKeyDown}>
      <DockAppFrame
        title="Automation"
        scope={scopeSwitch}
        actions={
          <>
            <DockSeg label="Automation views" value={tab} options={TABS} onChange={go} />
            <DockPrimaryButton icon={<Plus size={14} strokeWidth={2} aria-hidden />} label="New" onClick={() => setOpen({ kind: "new" })} />
          </>
        }
        find={find}
        detail={detail}
        status={<DockStatus live={state.loaded && !state.error}>{statusLine(inScopeAutomations, now)}</DockStatus>}
      >
        <LoadError error={state.error} onRetry={() => void state.refresh()} />
        {list()}
      </DockAppFrame>
      <OutboxToast client={client} held={state.held} heldItems={state.heldItems} />
    </div>
  );
}

/** The current time, moved on each minute: what Up next, "Today" and the next run are measured from. */
function useNow(step = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), step);
    return () => clearInterval(timer);
  }, [step]);
  return now;
}
