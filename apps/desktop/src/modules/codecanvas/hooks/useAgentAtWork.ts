"use client";
import { useCallback, useSyncExternalStore } from "react";
import { useStore } from "@xyflow/react";
import { getTerminalActivity, subscribeTerminalActivity } from "@/modules/codespace/services/terminal-activity-registry";

/** Whether the agent in node `nodeId` works on something now: a terminal by its output, a live agent by its status. */
export function useAgentAtWork(nodeId: string | null, paneId: string | null): boolean {
  const status = useStore(useCallback((flow) => (nodeId ? flow.nodeLookup.get(nodeId)?.data.status : undefined), [nodeId]));
  const running = useSyncExternalStore(
    useCallback((read) => (paneId ? subscribeTerminalActivity(paneId, read) : () => {}), [paneId]),
    () => paneId !== null && getTerminalActivity(paneId) === "running",
    () => false,
  );
  return running || status === "running";
}
