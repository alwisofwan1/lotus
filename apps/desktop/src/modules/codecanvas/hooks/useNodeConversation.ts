"use client";
import { useCallback, useEffect, useState } from "react";
import { canvasSessionStore, type CanvasSessionStore } from "../services/session-store";
import type { CanvasSessionRecord } from "../services/session-record";

export interface NodeConversationState {
  /** The saved row of the conversation the node is in; null until the CLI has made one. */
  conversation: CanvasSessionRecord | null;
  /** Read it again after a write. */
  refresh: () => void;
}

/**
 * The conversation an agent node is in, for its title. Found by the node's `resumeSessionId`, the
 * same id its runner resumes with, so the title can never be that of another conversation.
 */
export function useNodeConversation(
  projectId: string | null | undefined,
  providerSessionId: string | null | undefined,
  store: CanvasSessionStore = canvasSessionStore,
): NodeConversationState {
  const [rows, setRows] = useState<CanvasSessionRecord[]>([]);

  const [reads, setReads] = useState(0);
  const refresh = useCallback(() => setReads((count) => count + 1), []);

  // Again when the id moves: the row is written just before the node gets the id.
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    store.list(projectId).then(
      (saved) => { if (live) setRows(saved); },
      () => {}, // A node header must never break because its title could not be read.
    );
    return () => { live = false; };
  }, [projectId, store, providerSessionId, reads]);

  const conversation = providerSessionId ? rows.find((row) => row.providerSessionId === providerSessionId) ?? null : null;
  return { conversation, refresh };
}
