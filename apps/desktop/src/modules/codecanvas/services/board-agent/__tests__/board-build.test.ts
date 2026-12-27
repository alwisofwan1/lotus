import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { AgentStatusSnapshot } from "../../agent-status-registry";
import { buildAsk, buildersOn, defaultBuilder, jobView, newBuilderId, newBuilderOf, SETTLE_MS, type BoardJob } from "../board-build";
import { pageFile } from "../board-page-dom";

const agent = (id: string, data: Record<string, unknown> = {}): Node => ({ id, type: "agent", position: { x: 0, y: 0 }, data: { name: id, ...data } });
const live = (id: string, status: AgentStatusSnapshot["status"], more: Partial<AgentStatusSnapshot> = {}): AgentStatusSnapshot => ({ id, name: id, status, ...more });
const job: BoardJob = { id: "j", title: "Login", w: 340, h: 520, agentId: "Kai", agentName: "Kai", ask: "", at: 1_000 };

describe("who builds it", () => {
  const nodes = [agent("Kai"), agent("Nia"), agent("Bo", { assignedWorktreePath: "/tmp/copy" }), agent("Off"), agent("New")];
  const here = buildersOn(nodes, [live("Kai", "running"), live("Nia", "idle", { runner: "codex" }), live("Bo", "completed"), live("Off", "error")], () => undefined);

  it("lists the agents that can take it, and says how they are", () => {
    expect(here.map((b) => [b.name, b.mark, b.note])).toEqual([["Kai", "claude", "Working, takes it next"], ["Nia", "codex", "Free"], ["Bo", "claude", "Works in its own copy"]]);
  });

  it("starts with the last one picked, else a free one, else a new one", () => {
    expect(defaultBuilder(here, "Kai", "claude").id).toBe("Kai");
    expect(defaultBuilder(here, "closed", "claude").id).toBe("Nia");
    expect(newBuilderOf(defaultBuilder([], null, "codex").id)).toBe("codex");
    expect(defaultBuilder(here, newBuilderId("claude"), "codex").id).toBe("new:claude");
  });
});

describe("how the job goes", () => {
  const view = (status: AgentStatusSnapshot["status"] | null, more: { worked?: boolean; now?: number; since?: number; job?: Partial<BoardJob> } = {}) =>
    jobView({ ...job, ...more.job }, { node: status ? agent("Kai") : undefined, live: status ? live("Kai", status, { statusChangedAt: more.since }) : undefined, state: undefined, worked: more.worked ?? false, now: more.now ?? 2_000 }).phase;

  it("is done only after the agent worked and then rested", () => {
    expect(view("idle")).toBe("sent");
    expect(view("running")).toBe("working");
    expect(view("needs-you")).toBe("asks");
    // Between its earlier turn and this job it rests for a moment.
    expect(view("completed", { worked: true, since: 1_900 })).toBe("working");
    expect(view("completed", { worked: true, since: 2_000 - SETTLE_MS })).toBe("done");
  });

  it("believes only the end of a turn from an agent that tells no more", () => {
    const other = live("Kai", "running", { runner: "custom" });
    const on = { node: agent("Kai"), live: other, state: undefined, worked: false, now: 200_000 };
    expect(jobView(job, on).phase).toBe("working");
    expect(jobView(job, { ...on, fact: { paneId: "p", turn: "idle", atMs: 900 } as never }).phase).toBe("working");
    expect(jobView(job, { ...on, live: { ...other, status: "idle" }, fact: { paneId: "p", turn: "idle", atMs: 1_500 } as never }).phase).toBe("done");
  });

  it("counts from the fix, when the agent works on it again", () => {
    const again = { ...job, since: 100_000 };
    const on = { node: agent("Kai"), live: live("Kai", "idle"), state: undefined, worked: false, now: 120_000 };
    expect(jobView(again, on).phase).toBe("sent");
    expect(jobView(again, { ...on, now: 200_000 }).phase).toBe("stopped");
  });

  it("does not call a job done that nobody saw at work", () => {
    expect(view("idle", { now: 200_000 })).toBe("stopped");
    expect(view("error", { worked: true })).toBe("stopped");
    expect(view(null)).toBe("gone");
    expect(view(null, { job: { doneAt: 5 } })).toBe("done");
  });

  it("names the file it works on", () => {
    const state = { paneId: "p", currentTool: "edit", lastTool: "edit", lastFile: "/repo/src/LoginForm.tsx", filesTouched: [], errorCount: 0, lastErrorAt: null, lastPrompt: null, turnActive: true, eventCount: 1, lastEventAt: 1 };
    expect(jobView(job, { node: agent("Kai"), live: live("Kai", "running"), state, worked: true, now: 2_000 }).step).toBe("Editing LoginForm.tsx");
  });
});

it("sends the design as a file, and the user's own words", () => {
  const ask = buildAsk({ ...job, title: 'My "page"', ask: "put it at /login" }, "/tmp/login.html");
  expect(ask).toContain("/tmp/login.html");
  expect(ask).toContain("The user says: put it at /login");
  expect(ask).toContain("340 x 520");
  // A terminal cuts longer messages.
  expect(ask.length).toBeLessThan(2_400);
  const file = pageFile("A <b>", '<style>h1{color:red}</style><h1 onclick="x()">Hi</h1><script>x()</script>');
  expect(file).toContain("<title>A &lt;b&gt;</title>");
  expect(file).toContain("h1{color:red}");
  expect(file).not.toMatch(/script|onclick|Content-Security-Policy/);
});
