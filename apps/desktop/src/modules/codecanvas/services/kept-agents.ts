/**
 * Agents that were already running when this window opened: Lotus was restarted or reloaded and they
 * went on in the session daemon. The PTY pool learns about such a pane only when its board is drawn,
 * so until then this list is what says it is alive.
 */
import type { KeptCanvasAgent } from "@/lib/tauri/codecanvas";
import { hasPersistentPty } from "@/lib/pty-session-pool";
import { agentIdentityRegistry, type AgentIdentityRegistry } from "./agent-identity-registry";
import { agentTurnRegistry, type AgentTurnRegistry } from "./agent-turn-registry";

const waiting = new Set<string>();

/** The kept panes no board has taken over yet. */
export function keptPaneIds(): string[] {
  // Once drawn, the pool answers for the pane, also after it was closed there.
  for (const paneId of waiting) if (hasPersistentPty(paneId)) waiting.delete(paneId);
  return [...waiting];
}

export function rememberKeptAgents(
  agents: readonly KeptCanvasAgent[],
  identities: Pick<AgentIdentityRegistry, "get" | "record"> = agentIdentityRegistry,
  turns: Pick<AgentTurnRegistry, "record" | "touch"> = agentTurnRegistry,
): void {
  for (const { paneId, nodeId, projectId, name, turn, atMs } of agents) {
    waiting.add(paneId);
    // A board that was drawn first knows better: the name may have changed since the last save.
    if (name && !identities.get(paneId)) identities.record(paneId, { name, nodeId, projectId });
    if (turn && atMs !== null) turns.record({ paneId, turn, atMs });
  }
  turns.touch();
}

export function clearKeptAgentsForTests(): void {
  waiting.clear();
}
