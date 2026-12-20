/**
 * The Dock Agents app's list, as plain data: the Fleet panel's rows (`fleetSections`), regrouped by
 * what the user does with them — who waits, who works, who rests — instead of by node family.
 * Pure, so the grouping is tested without a DOM or a store.
 */
import type { AgentStatusSnapshot } from "../../../services/agent-status-registry";
import { FLEET_SECTION_TITLE, type FleetRow, type FleetSection, type FleetSectionId } from "../../../services/canvas-fleet-sections";
import { formatWaiting } from "../../../services/needs-you-queue";
import type { AgentNodeStatus } from "../../../types/canvas";

/** What the scope menu narrows the board to: everything, or one of the Fleet's families. */
export type AgentsScope = "all" | FleetSectionId;

export interface AgentsRow extends FleetRow {
  section: FleetSectionId;
  /** The runner as its header prints it (`Claude Code`, `Codex`), when the cell has one. */
  runner?: string;
  /** How long it has been in its state: `4m`. Empty when unknown. */
  since: string;
}

export interface AgentsGroup {
  id: string;
  title: string;
  rows: AgentsRow[];
}

const WORKING: ReadonlySet<AgentNodeStatus> = new Set<AgentNodeStatus>(["running", "connecting"]);

export function agentsGroups(
  sections: readonly FleetSection[],
  live: readonly AgentStatusSnapshot[],
  now: number,
  scope: AgentsScope,
  query: string,
): AgentsGroup[] {
  const liveById = new Map(live.map((snapshot) => [snapshot.id, snapshot]));
  const needle = query.trim().toLowerCase();
  const working: AgentsRow[] = [];
  const idle: AgentsRow[] = [];
  // A cell with no live status (a note, a plan, a quiet browser) is not idle: it keeps its family.
  const still = new Map<FleetSectionId, AgentsRow[]>();

  for (const section of sections) {
    if (scope !== "all" && scope !== section.id) continue;
    for (const fleetRow of section.rows) {
      const snapshot = liveById.get(fleetRow.id);
      const runner = snapshot?.runnerLabel?.trim() || undefined;
      const since = snapshot?.statusChangedAt !== undefined ? formatWaiting(Math.max(0, now - snapshot.statusChangedAt)) : "";
      const row: AgentsRow = { ...fleetRow, section: section.id, since, ...(runner ? { runner } : {}) };
      if (needle && !`${row.label} ${row.detail} ${row.runner ?? ""} ${row.state ?? ""}`.toLowerCase().includes(needle)) continue;
      if (!row.status) {
        const rows = still.get(section.id) ?? [];
        rows.push(row);
        still.set(section.id, rows);
      } else if (WORKING.has(row.status)) working.push(row);
      else idle.push(row);
    }
  }

  const groups: AgentsGroup[] = [
    { id: "working", title: "Working", rows: working },
    { id: "idle", title: "Idle", rows: idle },
    ...(["agents", "windows", "cards"] as const).map((id) => ({ id, title: FLEET_SECTION_TITLE[id], rows: still.get(id) ?? [] })),
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/** A state worth a pill in the Idle group: plain `ready` is the group's own meaning and needs none. */
export const IDLE_PILL: Partial<Record<AgentNodeStatus, string>> = {
  completed: "Finished",
  error: "Failed",
  stalled: "Quiet",
};
