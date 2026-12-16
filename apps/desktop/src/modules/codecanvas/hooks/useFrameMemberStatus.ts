"use client";
import { useCallback, useSyncExternalStore } from "react";
import { useStore } from "@xyflow/react";
import { agentStatusRegistry } from "../services/agent-status-registry";
import { worstFrameStatus } from "../services/canvas-frame-switcher";
import type { AgentNodeStatus } from "../types/canvas";

const subscribe = (listener: () => void) => agentStatusRegistry.subscribe(() => listener());

/**
 * A Space's members, live: how many there are and the most urgent agent status among them (the same rule the
 * Space chips use), so the Space can say "needs you" outside the Overview too. The member selector returns a
 * joined id string, so it only re-renders when membership changes, never on a pan or a drag.
 */
export function useFrameMemberStatus(frameId: string): { memberCount: number; status: AgentNodeStatus } {
  const memberKey = useStore((s) => {
    const ids: string[] = [];
    for (const n of s.nodeLookup.values()) if ((n.data as { frameId?: unknown } | undefined)?.frameId === frameId) ids.push(n.id);
    return ids.join("\n");
  });
  const getSnapshot = useCallback((): AgentNodeStatus => {
    if (!memberKey) return "idle";
    const members = new Set(memberKey.split("\n"));
    return worstFrameStatus(agentStatusRegistry.list().filter((s) => members.has(s.id)).map((s) => s.status));
  }, [memberKey]);
  const status = useSyncExternalStore(subscribe, getSnapshot, () => "idle" as AgentNodeStatus);
  return { memberCount: memberKey ? memberKey.split("\n").length : 0, status };
}
