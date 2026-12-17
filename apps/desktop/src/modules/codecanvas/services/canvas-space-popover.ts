import type { Node } from "@xyflow/react";
import type { AgentStatusSnapshot } from "./agent-status-registry";
import { buildFrameOverviewLabels } from "./canvas-frame-overview";
import { frameMembers, frameTitleOf } from "./canvas-frames";
import type { AgentNodeStatus } from "../types/canvas";

/**
 * The Space popover's context summary (Space Focus 7/7). Pure, and drawn only from what the board
 * already knows: the Space's members and the agent status registry, through the same Overview label the
 * Overview and the Switcher wear, so the three surfaces never disagree about a Space.
 */

export interface SpaceSummaryAgent {
  id: string;
  name: string;
  status: AgentNodeStatus;
}

export interface SpaceSummary {
  name: string;
  colorId: string | undefined;
  memberCount: number;
  /** "4 nodes · 2 agents". */
  headline: string;
  /** From the Overview label: an agent inside waits on the user. */
  needsYou: boolean;
  agents: SpaceSummaryAgent[];
}

/** Words for each status, short enough for one row. */
export const SPACE_AGENT_STATUS_WORD: Record<AgentNodeStatus, string> = {
  "needs-you": "needs you",
  error: "error",
  stalled: "stalled",
  running: "working",
  connecting: "starting",
  completed: "done",
  idle: "idle",
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function buildSpaceSummary(
  nodes: readonly Node[],
  frameId: string,
  snapshots: ReadonlyArray<Pick<AgentStatusSnapshot, "id" | "name" | "status">>,
): SpaceSummary {
  const frame = nodes.find((n) => n.id === frameId);
  const members = frameMembers(nodes, frameId);
  const memberIds = new Set(members.map((m) => m.id));
  const agents = snapshots
    .filter((s) => memberIds.has(s.id))
    .map((s) => ({ id: s.id, name: s.name || s.id, status: s.status }));
  const label = buildFrameOverviewLabels(nodes, snapshots)[frameId];
  const headline = agents.length > 0 ? `${plural(members.length, "node")} · ${plural(agents.length, "agent")}` : plural(members.length, "node");
  return {
    name: frame ? frameTitleOf(frame) : "",
    colorId: (frame?.data as { colorId?: string } | undefined)?.colorId,
    memberCount: members.length,
    headline,
    needsYou: label?.needsYou ?? false,
    agents,
  };
}
