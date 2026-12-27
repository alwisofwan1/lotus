"use client";
import { useMemo, useSyncExternalStore } from "react";
import { agentTurnRegistry } from "../services/agent-turn-registry";
import { livePaneIds, projectActivities, type ProjectActivity } from "../services/project-activity";

/** What the agents of every open project do, refreshed whenever one of them reports. */
export function useProjectActivities(): Map<string, ProjectActivity> {
  const version = useSyncExternalStore(agentTurnRegistry.subscribe, agentTurnRegistry.version, () => 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry reports through its version
  return useMemo(() => projectActivities(livePaneIds(), Date.now()), [version]);
}
