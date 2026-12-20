"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Eye, Factory, ListChecks, Plus, SquareArrowOutUpRight } from "lucide-react";
import {
  factoryChiefInbox,
  FactoryAgentsView,
  FactoryChiefDetail,
  FactoryNewRunSheet,
  factoryPrsInReview,
  factoryRepoCounts,
  factoryRowKey,
  FactoryRunDetailPane,
  groupFactoryRuns,
  needsYouCount,
  useFactoryChiefLine,
  type FactoryAgentsSource,
  type FactoryNewRunSource,
  type FactoryRunActions,
  type FactoryRunsHandle,
} from "@/modules/factory";
import { DockAppFrame, DockPrimaryButton, DockSeg, DockStatus, type DockDetail } from "../DockAppFrame";
import { DockFind } from "../DockFind";
import { DockEmpty, DockGroup, focusFirstDockRow } from "../DockList";
import { DockScope, type DockScopeItem } from "../DockScope";
import { DockFactoryFilterMenu, DockFactoryRunRow } from "./DockFactoryParts";
import { chiefItemKey, DockFactoryChiefList, useDockChiefHandlers } from "./DockFactoryChief";
import {
  factoryFilterCounts,
  factoryFilterLabel,
  factoryStatusLine,
  filterFactoryRows,
  keepFactoryRepo,
  keptFactoryRepo,
  type FactoryDockFilter,
} from "./dock-factory-model";

/** Runs (the list, or the Chief of Staff's inbox in the scope menu) or Agents (each repo's factory). */
export type FactoryDockView = "runs" | "chief" | "agents";

export interface DockFactoryAppViewProps {
  runs: Pick<FactoryRunsHandle, "rows" | "groups" | "loading" | "error"> & { needsYou?: number };
  actions: FactoryRunActions;
  /** The run to open, by `factoryWorkflowId(repo, issue)`; each new value opens its detail. */
  focusKey?: string | null;
  /** Where New run reads tickets and starts runs; without it there is no New run. */
  newRun?: FactoryNewRunSource;
  /** ⌘K's "New Factory run…": each new non-zero value opens New run once. */
  newRunRequest?: number;
  /** Where Agents reads and saves each repo's factory; without it Agents points to Tasks. */
  agents?: FactoryAgentsSource;
  /** Opens Tasks, where runs start from tickets. */
  onOpenTasks?: () => void;
  /** When the Chief of Staff last looked (Unix ms); absent: no Chief line in the status. */
  chiefCheckedAt?: number | null;
  /** A fixed clock for tests; live, it ticks each second while a run works. */
  now?: number;
}

const SEG = [
  { value: "runs", label: "Runs" },
  { value: "agents", label: "Agents" },
] as const;

/**
 * Factory in the Dock, in the one Dock frame (mockups/dock-redesign.html): the runs grouped by
 * where they stand, a scope for the repo (or the Chief of Staff's inbox), one filter chip, and a
 * run's full detail sliding over the list. Every action lives in the module's own panels.
 */
export function DockFactoryAppView({ runs, actions, focusKey, newRun, newRunRequest, agents, onOpenTasks, chiefCheckedAt, now }: DockFactoryAppViewProps) {
  const [view, setView] = useState<FactoryDockView>("runs");
  const [filter, setFilter] = useState<FactoryDockFilter | null>("active");
  const [query, setQuery] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chiefKey, setChiefKey] = useState<string | null>(null);
  // A run focused at mount counts as opened: a kept repo scope that hides it is let go.
  const [repoScope, setRepoScope] = useState<string | null>(() => {
    const kept = keptFactoryRepo();
    const focused = focusKey ? runs.rows.find((row) => factoryRowKey(row) === focusKey)?.repo : undefined;
    if (kept && focused && kept !== focused) {
      keepFactoryRepo(null);
      return null;
    }
    return kept;
  });
  const [openKey, setOpenKey] = useState<string | null>(focusKey ?? null);

  const pickRepo = (repo: string | null) => {
    setRepoScope(repo);
    keepFactoryRepo(repo);
  };
  // Opening a run the repo scope hides lets the scope go, so Back lands on a list that has it.
  const openRun = useCallback(
    (key: string) => {
      setOpenKey(key);
      setChiefKey(null);
      const repo = runs.rows.find((row) => factoryRowKey(row) === key)?.repo;
      if (repo && repoScope && repoScope !== repo) {
        setRepoScope(null);
        keepFactoryRepo(null);
      }
    },
    [runs.rows, repoScope],
  );
  // Another view closes the open item: a detail belongs to the list it was opened from.
  const showView = (next: FactoryDockView) => {
    if (next === view) return;
    setView(next);
    setOpenKey(null);
    setChiefKey(null);
  };

  // A new focus opens its run; adjusted while rendering, so the old run never shows first.
  const [seenFocus, setSeenFocus] = useState(focusKey);
  if (focusKey !== seenFocus) {
    setSeenFocus(focusKey);
    if (focusKey) {
      setView((was) => (was === "agents" ? "runs" : was));
      openRun(focusKey);
    }
  }
  // A request made before mount opens on mount.
  const [seenNewRun, setSeenNewRun] = useState(0);
  if (newRunRequest && newRunRequest !== seenNewRun) {
    setSeenNewRun(newRunRequest);
    if (newRun) setSheetOpen(true);
  }

  const anyWorking = runs.rows.some((row) => row.group === "working");
  const clock = useClock(anyWorking && now === undefined);
  const at = now ?? clock;
  const needsYou = runs.needsYou ?? needsYouCount(runs.rows);
  const repos = factoryRepoCounts(runs.rows);
  const repo = repoScope && repos.some((r) => r.repo === repoScope) ? repoScope : null;
  const inbox = factoryChiefInbox(runs.rows);
  const chiefLine = useFactoryChiefLine(inbox.needsYou.length, factoryPrsInReview(runs.rows), chiefCheckedAt, now);
  const handlers = useDockChiefHandlers(actions, openRun);

  const openedRow = openKey ? (runs.rows.find((row) => factoryRowKey(row) === openKey) ?? null) : null;
  const chiefItem = !openedRow && chiefKey ? (inbox.needsYou.find((item) => chiefItemKey(item) === chiefKey) ?? null) : null;
  const back = () => {
    setOpenKey(null);
    setChiefKey(null);
  };
  const detail: DockDetail | null =
    view === "agents"
      ? null
      : openedRow
        ? {
            key: `run:${openKey}`,
            content: <FactoryRunDetailPane row={openedRow} now={at} actions={actions} />,
            onBack: back,
            actions: openedRow.prUrl ? (
              <button type="button" className="dock-fa-icon" aria-label="Open pull request" title="Open pull request" onClick={() => void actions.openUrl(openedRow.prUrl!)}>
                <SquareArrowOutUpRight size={14} strokeWidth={1.9} aria-hidden />
              </button>
            ) : undefined,
          }
        : chiefItem
          ? {
              key: `chief:${chiefKey}`,
              content: (
                <div className="dock-fa-chief-detail">
                  <FactoryChiefDetail item={chiefItem} handlers={handlers} now={at} />
                </div>
              ),
              onBack: back,
            }
          : null;

  const scopeItem = (id: string, label: string, count: number | undefined, onSelect: () => void, icon?: ReactNode): DockScopeItem => ({ id, label, count, onSelect, icon });
  const scope =
    view === "agents" ? null : (
      <DockScope
        label={view === "chief" ? "Chief of Staff" : (repo ?? "All runs")}
        count={view === "chief" ? inbox.needsYou.length : repo ? repos.find((r) => r.repo === repo)?.count : runs.rows.length}
        selectedId={view === "chief" ? "chief" : repo ? `repo:${repo}` : "all"}
        sections={[
          {
            items: [
              scopeItem("all", "All runs", runs.rows.length, () => {
                showView("runs");
                pickRepo(null);
              }, <Factory size={13} strokeWidth={1.9} />),
              scopeItem("chief", "Chief of Staff", inbox.needsYou.length, () => showView("chief"), <Eye size={13} strokeWidth={1.9} />),
            ],
          },
          ...(repos.length > 0
            ? [
                {
                  title: "Repos",
                  items: repos.map((r) =>
                    scopeItem(`repo:${r.repo}`, r.repo, r.count, () => {
                      showView("runs");
                      pickRepo(r.repo);
                    }),
                  ),
                },
              ]
            : []),
        ]}
        footer={onOpenTasks ? [scopeItem("tasks", "Open Tasks", undefined, onOpenTasks, <ListChecks size={13} strokeWidth={1.9} />)] : undefined}
      />
    );

  const appActions = (
    <>
      <DockSeg label="Factory views" value={view === "agents" ? "agents" : "runs"} options={SEG} onChange={(next) => showView(next === "agents" ? "agents" : "runs")} />
      {newRun ? <DockPrimaryButton icon={<Plus size={14} strokeWidth={2} aria-hidden />} label="New run" onClick={() => setSheetOpen(true)} /> : null}
    </>
  );

  const find =
    view === "agents" ? null : (
      <DockFind
        value={query}
        onChange={setQuery}
        placeholder={view === "chief" ? "Search the Chief of Staff…" : "Search runs…"}
        chips={view === "runs" && filter ? [{ id: filter, label: factoryFilterLabel(filter), onRemove: () => setFilter(null) }] : []}
        trailing={view === "runs" ? <DockFactoryFilterMenu value={filter} counts={factoryFilterCounts(repo ? runs.rows.filter((row) => row.repo === repo) : runs.rows)} onChange={setFilter} /> : null}
        onArrowDown={() => focusFirstDockRow(document.activeElement)}
      />
    );

  const status = (
    <DockStatus live={anyWorking}>
      {factoryStatusLine(runs.rows.length, needsYou)}
      {chiefLine && view === "chief" ? ` · ${chiefLine}` : ""}
    </DockStatus>
  );

  return (
    <div className="dock-factory">
      <DockAppFrame title="Factory" scope={scope} actions={appActions} find={find} detail={detail} status={status}>
        {runs.error ? (
          <p role="alert" className="dock-fa-alert">
            Could not refresh the runs: {runs.error}
          </p>
        ) : null}
        {view === "agents" ? (
          agents ? (
            <div className="dock-fa-agents">
              <FactoryAgentsView source={agents} />
            </div>
          ) : (
            <DockEmpty
              icon={<Factory size={22} strokeWidth={1.6} />}
              title="No factory yet"
              hint="Add a GitHub ticket source in Tasks to set up a factory."
              action={onOpenTasks ? <button type="button" className="dock-fa-button" onClick={onOpenTasks}>Open Tasks</button> : null}
            />
          )
        ) : view === "chief" ? (
          <DockFactoryChiefList inbox={inbox} query={query} selected={chiefKey} onOpenItem={setChiefKey} onOpenRun={openRun} />
        ) : (
          <RunsList
            runs={runs}
            shownRepo={repo}
            filter={filter}
            query={query}
            now={at}
            openKey={openedRow ? openKey : null}
            showRepo={!repo && repos.length > 1}
            onOpen={openRun}
            openUrl={(url) => void actions.openUrl(url)}
            onNewRun={newRun ? () => setSheetOpen(true) : undefined}
            onOpenTasks={onOpenTasks}
            onClearFilters={() => {
              setFilter(null);
              setQuery("");
            }}
          />
        )}
      </DockAppFrame>
      {sheetOpen && newRun ? <FactoryNewRunSheet source={newRun} rows={runs.rows} onClose={() => setSheetOpen(false)} /> : null}
    </div>
  );
}

function RunsList({
  runs,
  shownRepo,
  filter,
  query,
  now,
  openKey,
  showRepo,
  onOpen,
  openUrl,
  onNewRun,
  onOpenTasks,
  onClearFilters,
}: {
  runs: DockFactoryAppViewProps["runs"];
  shownRepo: string | null;
  filter: FactoryDockFilter | null;
  query: string;
  now: number;
  openKey: string | null;
  showRepo: boolean;
  onOpen: (key: string) => void;
  openUrl: (url: string) => void;
  onNewRun?: () => void;
  onOpenTasks?: () => void;
  onClearFilters: () => void;
}) {
  if (runs.loading && runs.rows.length === 0) return <DockEmpty title="Loading runs…" />;
  if (runs.rows.length === 0) {
    return (
      <DockEmpty
        icon={<Factory size={22} strokeWidth={1.6} />}
        title="No Factory runs yet"
        hint="Start one from a GitHub issue or a Notion ticket."
        action={
          onNewRun ? (
            <button type="button" className="dock-fa-button" data-primary onClick={onNewRun}>
              Start your first run
            </button>
          ) : onOpenTasks ? (
            <button type="button" className="dock-fa-button" onClick={onOpenTasks}>
              Open Tasks
            </button>
          ) : null
        }
      />
    );
  }
  const groups = groupFactoryRuns(filterFactoryRows(runs.rows, { filter, repo: shownRepo, query }));
  if (groups.length === 0) {
    return (
      <DockEmpty
        title="No runs match"
        hint={filter ? `Nothing here is ${factoryFilterLabel(filter).toLowerCase()}.` : "Nothing matches the search."}
        action={
          <button type="button" className="dock-fa-button" onClick={onClearFilters}>
            Show every run
          </button>
        }
      />
    );
  }
  return (
    <>
      {groups.map((group) => (
        <DockGroup key={group.id} title={group.label} count={group.rows.length}>
          {group.rows.map((row) => (
            <DockFactoryRunRow
              key={row.id}
              row={row}
              now={now}
              showRepo={showRepo}
              selected={factoryRowKey(row) === openKey}
              onOpen={onOpen}
              openUrl={openUrl}
            />
          ))}
        </DockGroup>
      ))}
    </>
  );
}

/** A display clock: ticks once a second while a run works, so elapsed times count up. */
function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
