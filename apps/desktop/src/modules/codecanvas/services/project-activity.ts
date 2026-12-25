/**
 * What the agents of EVERY open project are doing, for the project menu.
 *
 * `agentStatusRegistry` cannot answer this: a node leaves it on unmount, so a project that is not on
 * screen has no entry at all. Two stores do survive a project switch: the PTY pool (which panes have a
 * process) and the hook facts (what each pane last reported). A pane counts only when both agree.
 *
 * A runner that reports no steps (Codex) never shows as working here. No word is better than a guess.
 */

import { getPersistentPtySnapshot, listPersistentPtyKeys } from "@/lib/pty-session-pool";
import { resolveAgentStatus } from "./agent-status-resolve";
import { agentTurnRegistry, type AgentTurnRegistry } from "./agent-turn-registry";
import { projectIdFromCanvasPaneId } from "./canvas-runtime-scope";

export interface ProjectActivity {
  working: number;
  needsYou: number;
}

/** The canvas panes that have a live process right now. */
export function livePaneIds(): string[] {
  return listPersistentPtyKeys().filter((key) => getPersistentPtySnapshot(key)?.ended === false);
}

export function projectActivities(
  paneIds: readonly string[],
  now: number,
  registry: Pick<AgentTurnRegistry, "get" | "answeredAt"> = agentTurnRegistry,
): Map<string, ProjectActivity> {
  const byProject = new Map<string, ProjectActivity>();
  for (const paneId of paneIds) {
    const projectId = projectIdFromCanvasPaneId(paneId);
    const fact = registry.get(paneId);
    if (!projectId || !fact) continue;
    const status = resolveAgentStatus({
      inferred: "idle",
      fact,
      reportsTurnEnd: true,
      reportsSteps: true,
      answeredAtMs: registry.answeredAt(paneId),
      now,
    });
    if (status !== "running" && status !== "needs-you") continue;
    const entry = byProject.get(projectId) ?? { working: 0, needsYou: 0 };
    if (status === "running") entry.working += 1;
    else entry.needsYou += 1;
    byProject.set(projectId, entry);
  }
  return byProject;
}
