"use client";
import { useMemo } from "react";
import { useNodeConnections, useNodesData } from "@xyflow/react";
import { formatNoteEditedAt } from "../../../services/nodes/note-title";
import { terminalDisplayName } from "../../../services/terminal/terminal-node-identity";
import type { NoteMetaParts } from "./note-meta-line";

type LinkedNode = NonNullable<NoteMetaParts["linked"]>;

/**
 * The first agent (else terminal) wired to this note, named the way its own header names it.
 * Other node kinds on a wire (another note, a browser) are not "who this note is for", so they
 * are skipped.
 */
function useLinkedNode(nodeId: string): LinkedNode | null {
  const connections = useNodeConnections({ id: nodeId });
  const peerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const connection of connections) ids.add(connection.source === nodeId ? connection.target : connection.source);
    return [...ids];
  }, [connections, nodeId]);
  const peers = useNodesData(peerIds);

  return useMemo(() => {
    const agent = peers.find((peer) => peer.type === "agent");
    if (agent) {
      const name = (agent.data as { name?: unknown }).name;
      return { kind: "agent", name: typeof name === "string" && name.trim() ? name.trim() : "agent" };
    }
    const terminal = peers.find((peer) => peer.type === "terminal");
    if (terminal) return { kind: "terminal", name: terminalDisplayName(terminal.data as { label?: unknown; terminalNumber?: unknown }) };
    return null;
  }, [peers]);
}

/**
 * What the meta line under the note's title says (note-meta-line.ts): who the note is linked to,
 * when it was last edited, and checklist progress. Stable while none of them change, so the
 * editor is not asked to redraw the line on every render.
 */
export function useNoteMeta(nodeId: string, progress: { done: number; total: number }, editedAt?: number, editedBy?: string): NoteMetaParts {
  const linked = useLinkedNode(nodeId);
  const edited = editedAt ? formatNoteEditedAt(editedAt, undefined, editedBy) : null;
  const { done, total } = progress;
  return useMemo(() => ({ edited, linked, progress: { done, total } }), [edited, linked, done, total]);
}
