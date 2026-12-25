"use client";

import {
  getAllTerminalSessions,
  getTerminalSessionStatus,
  subscribeTerminalSessionStatus,
  writeTerminalSessionConfirmed,
  type TerminalRuntimeStatus,
} from "@/modules/codespace/services/terminal-session-registry";
import { ptyWritesForMessage } from "@/modules/workspace-shell/services/composer-routing";
import { agentReplyRegistry } from "./agent-reply-registry";

/** The node a browser is wired to, and the pane its session runs in now. */
export interface MessageTarget {
  nodeId: string;
  paneId: string;
}
export type Delivery = { ok: true } | { ok: false; reason: string };

/** A terminal that is still starting gets the message when it is ready. */
const READY_WAIT_MS = 12_000;
const CLOSED: Delivery = { ok: false, reason: "The terminal is closed." };

const writable = (status: TerminalRuntimeStatus) => status === "live" || status === "detached";
const closed = (status: TerminalRuntimeStatus) => status === "failed" || status === "exited";

/** The pane of `nodeId` with a session; the node's own record of it can be an old one. */
function paneOf({ nodeId, paneId }: MessageTarget): string {
  if (getTerminalSessionStatus(paneId) !== "idle") return paneId;
  const its = getAllTerminalSessions().filter((session) => session.canvasTerminalId === nodeId || session.paneId === nodeId);
  return (its.find((session) => writable(session.status)) ?? its.find((session) => session.status === "starting"))?.paneId ?? paneId;
}

function ready(paneId: string): Promise<Delivery> {
  const now = getTerminalSessionStatus(paneId);
  if (writable(now)) return Promise.resolve({ ok: true });
  if (closed(now)) return Promise.resolve(CLOSED);
  return new Promise((resolve) => {
    const done = (delivery: Delivery) => {
      clearTimeout(timer);
      stop();
      resolve(delivery);
    };
    const timer = setTimeout(() => done({ ok: false, reason: "The terminal did not take it in time." }), READY_WAIT_MS);
    const stop = subscribeTerminalSessionStatus(paneId, (status) => {
      // Not from inside the subscribe call: `stop` is not there yet.
      if (writable(status)) queueMicrotask(() => done({ ok: true }));
      else if (closed(status)) queueMicrotask(() => done(CLOSED));
    });
  });
}

/** Sends `text`, one line, to the agent in that node. `submit` false: it only waits in its prompt. */
export async function sendToNode(target: MessageTarget, text: string, submit = true): Promise<Delivery> {
  // A live agent has a session of its own, not one of the terminals.
  const agent = agentReplyRegistry.get(target.nodeId);
  try {
    if (agent) {
      if (!submit && agent.insert) agent.insert(text);
      else if (agent.canReply() || agent.accepts?.()) await agent.sendReply(text);
      else return { ok: false, reason: "The agent is not running, or still busy." };
      return { ok: true };
    }
    const paneId = paneOf(target);
    const can = await ready(paneId);
    if (!can.ok) return can;
    // The text and its Enter apart: together an agent's prompt takes them as a paste and does not send.
    const [line, enter] = ptyWritesForMessage(text);
    if (!line) return { ok: true };
    await writeTerminalSessionConfirmed(paneId, line, { origin: "programmatic", intent: "conversation-prompt", submitted: submit, promptText: text });
    if (submit) await writeTerminalSessionConfirmed(paneId, enter, { origin: "programmatic" });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
