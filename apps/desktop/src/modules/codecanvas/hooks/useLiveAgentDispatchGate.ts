"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createLiveAgentDispatchGate,
  type LiveAgentDispatchFlushFailure,
} from "../services/live-agent-dispatch-buffer";

/**
 * A live agent's dispatch line (live-agent-dispatch-buffer.ts): returns the node's send function.
 * Prompts sent before the agent is ready wait in a bounded queue that flushes, in order, once
 * `canReply` turns true; a prompt sent while that flush runs goes behind it.
 */
export function useLiveAgentDispatchGate(
  canReply: boolean,
  submit: (text: string) => Promise<void>,
  onFlushFailed: (failure: LiveAgentDispatchFlushFailure) => void,
): (text: string) => Promise<void> | undefined {
  const latest = useRef({ canReply, submit, onFlushFailed });
  latest.current = { canReply, submit, onFlushFailed };
  const [gate] = useState(() =>
    createLiveAgentDispatchGate({
      submit: (text) => latest.current.submit(text),
      onFlushFailed: (failure) => latest.current.onFlushFailed(failure),
    }),
  );
  useEffect(() => {
    if (canReply) gate.flush();
  }, [canReply, gate]);
  return useCallback((text: string) => gate.dispatch(text, latest.current.canReply), [gate]);
}
