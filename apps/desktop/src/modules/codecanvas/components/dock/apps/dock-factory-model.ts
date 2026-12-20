import {
  FACTORY_WAITING_LINE,
  factoryCardLine,
  factoryPrChip,
  factoryProgressLine,
  factoryRefLabel,
  factoryRowAction,
  factoryStageBar,
  type FactoryGroupId,
  type FactoryRunRow,
  type FactoryStageStatus,
} from "@/modules/factory";

/**
 * What the Dock's Factory list shows, as pure functions: which runs a filter chip keeps, the row's
 * step line and pill, and the scope's repo. The module words each run; this only picks and joins.
 */

/** The find row's one state filter (mockup: Active / Needs you / Done). */
export type FactoryDockFilter = "active" | "needs-you" | "done";

export const FACTORY_DOCK_FILTERS: readonly { id: FactoryDockFilter; label: string; groups: readonly FactoryGroupId[] }[] = [
  // Active is every run still in play: waiting on you, going, or its PR waiting for review.
  { id: "active", label: "Active", groups: ["needs-you", "working", "ready"] },
  { id: "needs-you", label: "Needs you", groups: ["needs-you"] },
  // Done is every run that ended, merged or not, so nothing is left without a chip that shows it.
  { id: "done", label: "Done", groups: ["done", "stopped"] },
];

export function factoryFilterLabel(filter: FactoryDockFilter): string {
  return FACTORY_DOCK_FILTERS.find((f) => f.id === filter)!.label;
}

/** The rows a chip, a repo scope and the search text keep. No chip keeps every group. */
export function filterFactoryRows(
  rows: readonly FactoryRunRow[],
  { filter, repo, query }: { filter: FactoryDockFilter | null; repo: string | null; query: string },
): FactoryRunRow[] {
  const groups = filter ? FACTORY_DOCK_FILTERS.find((f) => f.id === filter)!.groups : null;
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (groups && !groups.includes(row.group)) return false;
    if (repo && row.repo !== repo) return false;
    if (!needle) return true;
    return `${factoryRefLabel(row.issue)} ${row.title} ${row.repo}`.toLowerCase().includes(needle);
  });
}

/** How many rows each chip would keep, for the filter menu. */
export function factoryFilterCounts(rows: readonly FactoryRunRow[]): Record<FactoryDockFilter, number> {
  const count = (filter: FactoryDockFilter) => filterFactoryRows(rows, { filter, repo: null, query: "" }).length;
  return { active: count("active"), "needs-you": count("needs-you"), done: count("done") };
}

export interface FactoryStep {
  /** 1-based place on the bar. */
  n: number;
  of: number;
  /** The stage's short name ("Build"). */
  label: string;
  segments: FactoryStageStatus[];
}

/** Where the run is on its stage bar; null before the runner reported any stage. */
export function factoryStep(row: Pick<FactoryRunRow, "progress" | "state">): FactoryStep | null {
  if (!row.progress) return null;
  const bar = factoryStageBar(row.progress, row.state);
  const at = bar.findIndex((seg) => seg.status !== "done");
  const index = at < 0 ? bar.length - 1 : at;
  return { n: index + 1, of: bar.length, label: bar[index].label, segments: bar.map((seg) => seg.status) };
}

/** The row's second line, most telling first: why it waits or what it does, then the step. */
export function factoryRowMeta(row: FactoryRunRow): string[] {
  const step = factoryStep(row);
  const stepText = step ? `step ${step.n} of ${step.of}` : null;
  if (row.state === "running") {
    const line = factoryProgressLine(row.progress) ?? FACTORY_WAITING_LINE;
    return stepText ? [line, stepText] : [line];
  }
  const parts = [factoryCardLine(row)];
  if (row.group === "needs-you" && stepText) parts.push(`${step!.label} · ${stepText}`);
  const chip = factoryPrChip(row);
  if (chip) parts.push(chip);
  return parts;
}

export type FactoryPillTone = "attention" | "working" | "review" | "done" | "quiet";

/** The short word on the right of a row: the verb a waiting run asks for, else where it is. */
export function factoryRowPill(row: Pick<FactoryRunRow, "group" | "state" | "progress">): { label: string; tone: FactoryPillTone } {
  switch (row.group) {
    case "needs-you":
      return { label: factoryRowAction(row.state) ?? "Needs you", tone: "attention" };
    case "working":
      return { label: row.progress ? "Running" : "In line", tone: "working" };
    case "ready":
      return { label: "PR open", tone: "review" };
    case "done":
      return { label: row.state === "merged" ? "Merged" : "Done", tone: "done" };
    default:
      return { label: row.state === "pr-closed" ? "Closed" : "Stopped", tone: "quiet" };
  }
}

/** The ticket's own page: Notion's, or the GitHub issue. */
export function factoryIssueUrl(row: Pick<FactoryRunRow, "ticket" | "repo" | "issue">): string {
  return row.ticket.notion ? row.ticket.notion.url : `https://github.com/${row.repo}/issues/${row.issue}`;
}

/** The status line: how many runs, how many wait on you. */
export function factoryStatusLine(total: number, needsYou: number): string {
  const runs = `${total} ${total === 1 ? "run" : "runs"}`;
  return needsYou > 0 ? `${runs} · ${needsYou} ${needsYou === 1 ? "needs" : "need"} you` : runs;
}

/** The Runs list's repo scope, shared with the full Factory page's Runs filter (same key). */
const REPO_SCOPE_KEY = "lotus.factory.repo-filter.runs";

export function keptFactoryRepo(): string | null {
  try {
    return window.localStorage.getItem(REPO_SCOPE_KEY);
  } catch {
    return null;
  }
}

export function keepFactoryRepo(repo: string | null) {
  try {
    if (repo) window.localStorage.setItem(REPO_SCOPE_KEY, repo);
    else window.localStorage.removeItem(REPO_SCOPE_KEY);
  } catch {
    // Blocked storage: the scope holds until the Dock closes.
  }
}
