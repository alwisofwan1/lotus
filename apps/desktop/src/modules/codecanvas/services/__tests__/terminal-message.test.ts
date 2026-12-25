import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  status: new Map<string, string>(),
  sessions: [] as { paneId: string; canvasTerminalId?: string; status: string }[],
  writes: [] as [string, string][],
  told: null as null | ((status: string) => void),
}));
vi.mock("@/modules/codespace/services/terminal-session-registry", () => ({
  getAllTerminalSessions: () => h.sessions,
  getTerminalSessionStatus: (paneId: string) => h.status.get(paneId) ?? "idle",
  subscribeTerminalSessionStatus: (_paneId: string, fn: (status: string) => void) => {
    h.told = fn;
    return () => {};
  },
  writeTerminalSessionConfirmed: async (paneId: string, data: string) => void h.writes.push([paneId, data]),
}));

import { agentReplyRegistry } from "../agent-reply-registry";
import { sendToNode } from "../terminal-message";

const target = { nodeId: "t1", paneId: "pane-1" };

beforeEach(() => {
  h.status.clear();
  h.sessions.length = h.writes.length = 0;
});

describe("a message to the agent in a terminal", () => {
  it("is typed, then sent with an Enter of its own", async () => {
    h.status.set("pane-1", "live");
    expect(await sendToNode(target, "Fix it")).toEqual({ ok: true });
    expect(h.writes).toEqual([["pane-1", "Fix it"], ["pane-1", "\r"]]);
  });

  it("waits in the prompt when it is not to be sent", async () => {
    h.status.set("pane-1", "live");
    await sendToNode(target, "Look at this", false);
    expect(h.writes).toEqual([["pane-1", "Look at this"]]);
  });

  it("finds the session by its terminal when the pane has another name now", async () => {
    h.sessions.push({ paneId: "pane-2", canvasTerminalId: "t1", status: "live" });
    h.status.set("pane-2", "live");
    await sendToNode(target, "Hi");
    expect(h.writes[0][0]).toBe("pane-2");
  });

  it("waits for a terminal that is starting", async () => {
    h.status.set("pane-1", "starting");
    const sent = sendToNode(target, "Hi");
    await Promise.resolve();
    expect(h.writes).toEqual([]);
    h.status.set("pane-1", "live");
    h.told?.("live");
    expect(await sent).toEqual({ ok: true });
  });

  it("says that a terminal is closed, and writes nothing", async () => {
    h.status.set("pane-1", "exited");
    expect(await sendToNode(target, "Hi")).toEqual({ ok: false, reason: "The terminal is closed." });
    expect(h.writes).toEqual([]);
  });

  it("goes to a live agent by its own session", async () => {
    const sendReply = vi.fn();
    const stop = agentReplyRegistry.register("t1", { canReply: () => true, sendReply });
    expect(await sendToNode(target, "Hi")).toEqual({ ok: true });
    expect(sendReply).toHaveBeenCalledWith("Hi");
    stop();
  });
});
