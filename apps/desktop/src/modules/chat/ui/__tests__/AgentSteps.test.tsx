import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentStep } from "@/lib/tauri/browser-agent-steps";

const rust = vi.hoisted(() => ({ steps: [] as unknown[], changed: (() => {}) as (label: string) => void }));
vi.mock("@/lib/tauri/browser-agent-steps", () => ({
  readAgentSteps: vi.fn(async () => rust.steps),
  readAgentStepPicture: vi.fn(async () => new Blob(["x"])),
  listenAgentSteps: vi.fn(async (on: (label: string) => void) => {
    rust.changed = on;
    return () => {};
  }),
}));

import { inRun, lastRun, RUN_REST_MS } from "@/modules/browser/domain/agent-steps";
import type { TimelineRow } from "../../domain/timeline";
import { hideSteps, resetAgentStepsForTest } from "@/modules/browser/store/agent-steps-store";
import { AgentSteps, AgentStepsChip } from "@/modules/browser/ui/AgentSteps";
import { runsUnderRows, StepsRow, useStepRows } from "../timeline/BrowserRows";

const step = (n: number, more: Partial<AgentStep> = {}): AgentStep => ({ id: `s${n}`, at: 1000 + n, ms: 1000, agent: "Mio", verb: "Clicked", object: `Button ${n}`, target: { x: 0.1, y: 0.5, width: 0.2, height: 0.1 }, failed: null, secret: false, picture: true, result: false, ...more });
const rows = [
  { kind: "user", id: "u1", turnId: "1", at: 1000 },
  { kind: "assistant", id: "a1", turnId: "1" },
  { kind: "user", id: "u2", turnId: "2", at: 5000 },
  { kind: "assistant", id: "a2", turnId: "2" },
] as unknown as TimelineRow[];

const ask = vi.fn();
function Chat({ working = false }: { working?: boolean }) {
  const runs = useStepRows("s", rows);
  return (
    <>
      {rows.map((row) => <div key={row.id} data-testid={row.id}>{runs.has(row.id) && <StepsRow slot="s" live={working && row.id === "a2"} {...runs.get(row.id)!} />}</div>)}
      <AgentStepsChip slot="s" doing={working ? { agent: "Mio", color: "red", verb: "clicking" } : null} />
      <AgentSteps slot="s" working={working} onAsk={ask} />
    </>
  );
}
const open = async (steps: AgentStep[], working = false) => {
  rust.steps = steps;
  await act(async () => void render(<Chat working={working} />));
};
const count = () => document.querySelector(".as-count")?.textContent;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  ask.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => resetAgentStepsForTest());
});

describe("agent steps", () => {
  it("cuts the steps by message, and by rest where there is none", () => {
    const runs = runsUnderRows(rows);
    expect([...runs]).toEqual([["a1", { from: 1000, to: 5000 }], ["a2", { from: 5000, to: null }]]);
    const steps = [step(1), step(2), step(3, { at: 4000 + RUN_REST_MS })];
    expect(inRun(steps, runs.get("a1")!).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(lastRun(steps).from).toBe(4000 + RUN_REST_MS);
  });

  it("says how many under the reply, and opens on the first", async () => {
    await open([step(1), step(2), step(3, { verb: "Saw", object: "Welcome", result: true, target: null })]);
    expect(screen.getByTestId("a2").textContent).toBe("");
    const line = screen.getByRole("button", { name: /3 steps in the browser · 3s/ });
    expect(screen.getByTestId("a1").contains(line)).toBe(true);
    await act(async () => void fireEvent.click(line));
    expect(count()).toBe("1 of 3");
    const viewer = screen.getByRole("region");
    await act(async () => void fireEvent.keyDown(viewer, { key: "ArrowRight" }));
    await act(async () => void fireEvent.keyDown(viewer, { key: "ArrowRight" }));
    await act(async () => void fireEvent.keyDown(viewer, { key: "ArrowRight" }));
    expect(count()).toBe("3 of 3");
    await act(async () => void fireEvent.keyDown(viewer, { key: "Escape" }));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("opens on the step that failed, and asks for a fix", async () => {
    await open([step(1), step(2, { verb: "Could not click", object: "Create account", failed: "It is covered by <div.cookie>." })]);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Stopped at step 2/ })));
    expect(count()).toBe("2 of 2");
    fireEvent.click(screen.getByRole("button", { name: "Ask Mio to fix it" }));
    expect(ask).toHaveBeenCalledWith("Step 2 in the browser failed: could not click “Create account”. It is covered by <div.cookie>. Please fix it.");
    expect(screen.getByRole("button", { name: "In your message" })).toHaveProperty("disabled", true);
  });

  it("plays to the end, then stops", async () => {
    await open([step(1), step(2), step(3)]);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /3 steps/ })));
    vi.useFakeTimers();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Play the steps" })));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1200)));
    expect(count()).toBe("2 of 3");
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
    expect(count()).toBe("3 of 3");
    expect(screen.getByRole("button", { name: "Play the steps" })).toBeTruthy();
  });

  it("follows the agent while it works, until a step is picked", async () => {
    const now = (n: number) => step(n, { at: 5000 + n });
    await open([now(1)], true);
    await act(async () => void fireEvent.click(screen.getByTitle("See the steps so far")));
    rust.steps = [now(1), now(2)];
    await act(async () => rust.changed("main-browser--s"));
    expect(count()).toBe("2 of 2");
    expect(screen.getByRole("button", { name: "Back to live" })).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByTitle("Previous step (←)")));
    rust.steps = [now(1), now(2), now(3)];
    await act(async () => rust.changed("main-browser--s"));
    expect(count()).toBe("1 of 3");
    expect(screen.getByTestId("a2").textContent).toContain("Step 3 in the browser · Clicked Button 3");
    act(() => hideSteps("s"));
  });
});
