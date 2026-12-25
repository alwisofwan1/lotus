import { describe, expect, it, vi } from "vitest";
import { createConversationFollow } from "../conversation-follow";

const PANE = "canvas:p1:agent-1";

function setup() {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const start = () => {
    let emit: (paneId: string, conversationId?: string | null) => void = () => {};
    const follow = createConversationFollow((onStopped) => { emit = onStopped; return () => {}; }, () => storage);
    return { follow, stopped: (paneId: string, conversationId?: string | null) => emit(paneId, conversationId) };
  };
  return { start };
}

describe("conversationFollow", () => {
  it("tells a node which conversation its own agent is in", () => {
    const { follow, stopped } = setup().start();
    const heard = vi.fn();
    follow.follow(PANE, heard);
    stopped("canvas:p1:agent-2", "other");
    stopped(PANE, null);
    stopped(PANE, "after-clear");
    expect(heard.mock.calls).toEqual([["after-clear"]]);
  });

  it("keeps a move made while the node was not on screen, also over a restart, and tells it once", () => {
    const app = setup();
    const first = app.start();
    first.follow.follow(PANE, vi.fn())();
    first.stopped(PANE, "moved-1");
    first.stopped(PANE, "moved-2");

    const second = app.start();
    const heard = vi.fn();
    second.follow.follow(PANE, heard)();
    second.follow.follow(PANE, heard);
    expect(heard.mock.calls).toEqual([["moved-2"]]);
  });

  it("does not let an old cleanup remove the listener of a remount", () => {
    const { follow, stopped } = setup().start();
    const heard = vi.fn();
    const stopOld = follow.follow(PANE, vi.fn());
    follow.follow(PANE, heard);
    stopOld();
    stopped(PANE, "c2");
    expect(heard).toHaveBeenCalledWith("c2");
  });
});
