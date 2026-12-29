import { describe, expect, it } from "vitest";

import type { ChatThread } from "../../runtime/chat-runtime-client";
import { teamCounts, teamOf } from "../team";

const thread = (id: string, over: Partial<ChatThread> = {}): ChatThread => ({
  id, cwd: "/w", model: null, permissionMode: "default", runner: "claude", provider: null, effort: null, providerSessionId: null,
  account: null, createdAt: 0, updatedAt: 0, title: id, importedFrom: null, archived: false, pinnedAt: null, lastTurnEndedAt: null,
  lastReadAt: null, turnStartedAt: null, status: null, parentId: "lead", ...over,
});
const lead = thread("lead", { parentId: null });
const working = (id: string, at: number) => thread(id, { status: "working", turnStartedAt: at, createdAt: at });
const states = (threads: ChatThread[]) => teamOf(lead, [lead, ...threads]).map((a) => [a.thread.id, a.state]);

describe("teamOf", () => {
  it("is empty once nobody works", () => {
    expect(states([thread("a", { lastTurnEndedAt: 5 })])).toEqual([]);
  });

  it("puts who needs the user first and leaves out agents that finished before this round", () => {
    const old = thread("old", { lastTurnEndedAt: 50 });
    const done = thread("done", { lastTurnEndedAt: 150 });
    const asks = thread("asks", { status: "waiting", turnStartedAt: 101, createdAt: 101 });
    expect(states([old, done, working("w", 100), asks])).toEqual([["asks", "needsYou"], ["w", "working"], ["done", "done"]]);
  });

  it("counts an agent as working while it is checked, and does not list its verifier", () => {
    const checked = thread("a", { createdAt: 1, lastTurnEndedAt: 5, verify: { status: "verifying", round: 1, rounds: 2 } });
    const verifier = thread("v", { parentId: "a", role: "verifier", status: "waiting" });
    expect(states([checked])).toEqual([["a", "working"]]);
    expect(states([checked, verifier])).toEqual([["a", "needsYou"]]);
  });

  it("counts in words and leaves zeros out", () => {
    const team = teamOf(lead, [lead, working("a", 1), working("b", 1)]);
    expect(teamCounts(team)).toEqual({ needsYou: null, working: "2 agents working", done: null });
  });
});
