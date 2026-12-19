"use client";
import { useSyncExternalStore } from "react";
import { agentStatusRegistry } from "../services/agent-status-registry";

/**
 * A string that changes when an agent joins, leaves or is renamed — and only then.
 *
 * The composer reads `agentStatusRegistry.list()` while it renders (the target label, the hint
 * phrases), but nothing re-rendered it when the roster moved, so "● Lotus" could stay up after a
 * focused agent registered while Enter already routed to that agent. Subscribing to the registry
 * fixes that; keying the snapshot by id and name (not status) keeps a busy agent's status ticks
 * from re-rendering the bar.
 */
export function useAgentRosterKey(): string {
  return useSyncExternalStore(agentStatusRegistry.subscribe, rosterKey, rosterKey);
}

function rosterKey(): string {
  return agentStatusRegistry.list().map((agent) => `${agent.id}:${agent.name}`).join("|");
}
