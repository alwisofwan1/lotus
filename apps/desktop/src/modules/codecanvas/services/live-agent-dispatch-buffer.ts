export const MAX_LIVE_AGENT_STARTUP_DISPATCHES = 50;

export const LIVE_AGENT_DISPATCH_BUFFER_FULL = "Live agent startup dispatch buffer is full.";

/** What a flush that stopped on a failed submit leaves behind. */
export interface LiveAgentDispatchFlushFailure {
  written: string[];
  /** The prompt whose submit failed. */
  failed: string;
  /** Prompts queued behind it, never sent: the agent's PTY just refused a write. */
  unsent: string[];
}

/**
 * One live agent's dispatch line. A prompt goes straight to `submit` only when the agent can reply
 * and nothing waits; otherwise it joins the queue, so a prompt sent while startup prompts are still
 * flushing lands behind them, never between them. Each queued prompt stays its own turn and waits
 * for the previous submit's receipt. The first failed submit stops the flush: the rest is reported,
 * not written into a PTY that just failed.
 */
export interface LiveAgentDispatchGate {
  /**
   * Undefined: queued until the agent is ready. A promise: settles with this prompt's own write,
   * also when it waits behind a flush. Rejects at once when the queue is full.
   */
  dispatch: (text: string, ready: boolean) => Promise<void> | undefined;
  /** Start flushing the queue. A no-op while a flush runs or nothing waits. */
  flush: () => void;
  pending: () => readonly string[];
}

type Entry = { text: string; settle?: { resolve: () => void; reject: (err: unknown) => void } };

export function createLiveAgentDispatchGate(opts: {
  submit: (text: string) => Promise<void>;
  onFlushFailed?: (failure: LiveAgentDispatchFlushFailure) => void;
  maxPending?: number;
}): LiveAgentDispatchGate {
  const limit = Math.max(1, Math.floor(opts.maxPending ?? MAX_LIVE_AGENT_STARTUP_DISPATCHES));
  const queue: Entry[] = [];
  let flushing = false;

  const run = async () => {
    const written: string[] = [];
    try {
      while (queue.length > 0) {
        const entry = queue[0];
        try {
          await opts.submit(entry.text);
        } catch (err) {
          const dropped = queue.splice(0);
          dropped.forEach((item) => item.settle?.reject(err));
          opts.onFlushFailed?.({ written, failed: entry.text, unsent: dropped.slice(1).map((item) => item.text) });
          return;
        }
        queue.shift();
        written.push(entry.text);
        entry.settle?.resolve();
      }
    } finally {
      flushing = false;
    }
  };

  const flush = () => {
    if (flushing || queue.length === 0) return;
    flushing = true;
    void run();
  };

  return {
    dispatch(text, ready) {
      if (ready && !flushing && queue.length === 0) return opts.submit(text);
      if (queue.length >= limit) return Promise.reject(new Error(LIVE_AGENT_DISPATCH_BUFFER_FULL));
      if (!ready) {
        queue.push({ text });
        return undefined;
      }
      const written = new Promise<void>((resolve, reject) => queue.push({ text, settle: { resolve, reject } }));
      flush();
      return written;
    },
    flush,
    pending: () => queue.map((entry) => entry.text),
  };
}
