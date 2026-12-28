/**
 * What the agents of EVERY open project are doing, for the project menu.
 *
 * `agentStatusRegistry` cannot answer this: a node leaves it on unmount, so a project that is not on
 * screen has no entry at all. Three stores do survive a project switch: the PTY pool (which panes have
 * a process), the hook facts (what each pane last reported) and the agents' names. After a restart of
 * Lotus `kept-agents` fills them for the boards that are not drawn yet.
 *
 * Claude and Codex both report by hook. A runner that reports no steps never shows as working here:
 * no word is better than a guess.
 */

import { getPersistentPtySnapshot, listPersistentPtyKeys } from "@/lib/pty-session-pool";
import { agentIdentityRegistry, type AgentIdentityRegistry } from "./agent-identity-registry";
import { resolveAgentStatus } from "./agent-status-resolve";
import { agentTurnRegistry, type AgentTurnRegistry } from "./agent-turn-registry";
import { projectIdFromCanvasPaneId } from "./canvas-runtime-scope";
import { keptPaneIds } from "./kept-agents";
import { projectVisits, type ProjectVisits } from "./project-visits";

export interface ProjectAgent {
  nodeId: string;
  /** Null for a pane whose node this window has not drawn yet. */
  name: string | null;
}

export interface ProjectActivity {
  needsYou: ProjectAgent[];
  /** Ended a turn after the project left the screen. */
  finished: ProjectAgent[];
  working: ProjectAgent[];
  /** Every agent with a live process, whatever it does: these can be searched by name. */
  agents: ProjectAgent[];
}

/** The canvas panes that have a live process right now. */
export function livePaneIds(): string[] {
  return [...listPersistentPtyKeys().filter((key) => getPersistentPtySnapshot(key)?.ended === false), ...keptPaneIds()];
}

export interface ProjectActivitySources {
  turns?: Pick<AgentTurnRegistry, "get" | "answeredAt">;
  identities?: Pick<AgentIdentityRegistry, "get">;
  visits?: Pick<ProjectVisits, "leftAt">;
}

export function projectActivities(
  paneIds: readonly string[],
  now: number,
  { turns = agentTurnRegistry, identities = agentIdentityRegistry, visits = projectVisits }: ProjectActivitySources = {},
): Map<string, ProjectActivity> {
  const byProject = new Map<string, ProjectActivity>();
  for (const paneId of paneIds) {
    const projectId = projectIdFromCanvasPaneId(paneId);
    if (!projectId) continue;
    const identity = identities.get(paneId);
    const agent: ProjectAgent = {
      nodeId: identity?.nodeId ?? paneId.trim().split(":").slice(2).join(":"),
      name: identity?.name ?? null,
    };
    const entry = byProject.get(projectId) ?? { needsYou: [], finished: [], working: [], agents: [] };
    byProject.set(projectId, entry);
    entry.agents.push(agent);

    const fact = turns.get(paneId);
    if (!fact) continue;
    const answeredAtMs = turns.answeredAt(paneId);
    const status = resolveAgentStatus({ inferred: "idle", fact, reportsTurnEnd: true, reportsSteps: true, answeredAtMs, now });
    const leftAt = visits.leftAt(projectId);
    if (status === "needs-you") entry.needsYou.push(agent);
    else if (status === "running") entry.working.push(agent);
    else if (fact.turn === "idle" && leftAt !== undefined && fact.atMs > leftAt && (answeredAtMs ?? 0) <= fact.atMs) {
      entry.finished.push(agent);
    }
  }
  return byProject;
}

/** The agent to land on when the project is opened: the one that asks, else the one that finished. */
export function agentToLandOn(activity: ProjectActivity | undefined): string | undefined {
  return (activity?.needsYou[0] ?? activity?.finished[0])?.nodeId;
}

/** A live agent whose name starts with the search text. */
export function agentNamed(activity: ProjectActivity | undefined, needle: string): ProjectAgent | undefined {
  return needle ? activity?.agents.find((agent) => agent.name?.toLowerCase().startsWith(needle)) : undefined;
}
