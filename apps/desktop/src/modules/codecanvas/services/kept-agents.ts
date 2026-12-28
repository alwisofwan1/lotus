/**
 * Agents that were already running when this window opened: Lotus was restarted or reloaded and they
 * went on in a session daemon, here or on another machine. The PTY pool learns about such a pane only
 * when its board is drawn, so until then this list is what says it is alive.
 */
import type { KeptCanvasAgent } from "@/lib/tauri/codecanvas";
import { hasPersistentPty } from "@/lib/pty-session-pool";
import { agentIdentityRegistry, type AgentIdentityRegistry } from "./agent-identity-registry";
import { agentTurnRegistry, type AgentTurnRegistry } from "./agent-turn-registry";

/** Per machine, `""` for this one: the kept panes no board has taken over yet. */
const waiting = new Map<string, Set<string>>();

export function keptPaneIds(): string[] {
  // Once drawn, the pool answers for the pane, also after it was closed there.
  for (const panes of waiting.values()) for (const paneId of panes) if (hasPersistentPty(paneId)) panes.delete(paneId);
  return [...waiting.values()].flatMap((panes) => [...panes]);
}

/** `agents` is everything that runs on `machine` now, so one that is no longer in it has ended. */
export function rememberKeptAgents(
  agents: readonly KeptCanvasAgent[],
  machine = "",
  identities: Pick<AgentIdentityRegistry, "get" | "record"> = agentIdentityRegistry,
  turns: Pick<AgentTurnRegistry, "get" | "record" | "touch"> = agentTurnRegistry,
): void {
  const before = keptPaneIds().join();
  waiting.set(machine, new Set(agents.map((agent) => agent.paneId)));
  for (const { paneId, nodeId, projectId, name, turn, atMs } of agents) {
    // A board that was drawn first knows better: the name may have changed since the last save.
    if (name && !identities.get(paneId)) identities.record(paneId, { name, nodeId, projectId });
    if (turn && atMs !== null && (turns.get(paneId)?.atMs ?? 0) < atMs) turns.record({ paneId, turn, atMs });
  }
  if (keptPaneIds().join() !== before) turns.touch();
}

export function clearKeptAgentsForTests(): void {
  waiting.clear();
}
