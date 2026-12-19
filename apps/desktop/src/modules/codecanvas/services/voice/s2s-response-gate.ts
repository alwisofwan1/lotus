import type { S2sSessionRefs } from "./s2s-session-types";

/**
 * One provider response at a time, and the `say` queue that waits for a quiet moment.
 *
 * A provider response is being made (from the user's turn end, a tool continuation or `say`) while
 * its response.done has not come. A second response.create then is a provider error, which ends the
 * session. `say` therefore waits: a response.create during the user's turn or the model's own reply
 * would cut one of them off. Everything queued goes out as one message.
 */

export interface S2sResponseGate {
  /** Mark a response as open (true) or finished (false). */
  setOpen: (open: boolean) => void;
  /** Send everything queued if nobody is talking and no response is open. */
  flush: () => void;
  /** Queue `text` for the model to speak about, then try to send. Dropped with no session. */
  say: (text: string) => void;
}

export function createS2sResponseGate({
  portRef,
  sessionIdRef,
  sessionRef,
  playerRef,
  healthRef,
}: Pick<S2sSessionRefs, "portRef" | "sessionIdRef" | "sessionRef" | "playerRef" | "healthRef">): S2sResponseGate {
  let responseOpen = false;
  let sayQueue: string[] = [];

  const flush = () => {
    const sid = sessionIdRef.current;
    if (!sid) {
      sayQueue = [];
      responseOpen = false;
      return;
    }
    const { phase } = sessionRef.current;
    const quiet =
      !responseOpen &&
      (phase === "listening" || phase === "thinking") &&
      !playerRef.current?.active &&
      healthRef.current.tools !== "running";
    if (!quiet || sayQueue.length === 0) return;
    const text = sayQueue.join("\n\n");
    sayQueue = [];
    responseOpen = true;
    void portRef.current.s2s.say(sid, text).catch(() => {
      responseOpen = false;
    });
  };

  const say = (text: string) => {
    if (!sessionIdRef.current || !text.trim()) return;
    sayQueue.push(text.trim());
    flush();
  };

  const setOpen = (open: boolean) => {
    responseOpen = open;
  };

  return { setOpen, flush, say };
}
