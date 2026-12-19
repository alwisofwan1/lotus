import { describe, it, expect, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { buildCommandSheetItems, filterCommandSheetItems, GROUP_LABEL } from "../command-sheet-items";

const runs = [
  { repo: "o/r", issue: 6, title: "Exit lifecycle", statusWord: "Working" },
  { repo: "o/r", issue: 7, title: "Audio ding", statusWord: "Needs you" },
];
const factoryRows = (items: ReturnType<typeof buildCommandSheetItems>) => items.filter((item) => item.group === "factory");

describe("placing a Factory Run from ⌘K (#146)", () => {
  it("offers each run under Factory, and a row places that run", () => {
    const onAddFactoryRun = vi.fn();
    const rows = factoryRows(buildCommandSheetItems({ nodes: [], clis: [], factoryRuns: runs, onAddFactoryRun }));
    expect(GROUP_LABEL.factory).toBe("Factory");
    expect(rows.map((r) => r.title)).toEqual(["#6 Exit lifecycle", "#7 Audio ding"]);
    // One repo: saying it on every row says nothing. The state is a pill, not detail text.
    expect(rows[1].detail).toBe("");
    expect(rows[1].status).toEqual({ label: "Needs you", tone: "warn" });
    const action = rows[0].action;
    if (action.kind === "custom") action.run();
    expect(onAddFactoryRun).toHaveBeenCalledWith(runs[0]);
  });

  it("finds a run by typing factory", () => {
    const items = buildCommandSheetItems({ nodes: [], clis: [], factoryRuns: runs, onAddFactoryRun: vi.fn() });
    expect(filterCommandSheetItems(items, "factory audio")[0].title).toBe("#7 Audio ding");
  });

  it("does not offer a run already on the canvas", () => {
    const onBoard = { id: "f", type: "factory", position: { x: 0, y: 0 }, data: { repo: "O/R", issue: 6, title: "x" } } as Node;
    const rows = factoryRows(buildCommandSheetItems({ nodes: [onBoard], clis: [], factoryRuns: runs, onAddFactoryRun: vi.fn() }));
    expect(rows.map((r) => r.title)).toEqual(["#7 Audio ding"]);
  });

  it("does not offer a Stopped or Done run, and names the repo only when runs come from several", () => {
    const mixed = [...runs, { repo: "o/other", issue: 9, title: "Old work", statusWord: "Stopped" }, { repo: "o/r", issue: 10, title: "Shipped", statusWord: "Done" }];
    const rows = factoryRows(buildCommandSheetItems({ nodes: [], clis: [], factoryRuns: mixed, onAddFactoryRun: vi.fn() }));
    expect(rows.map((r) => r.title)).toEqual(["#6 Exit lifecycle", "#7 Audio ding"]);
    expect(rows[0].detail).toBe("o/r");
  });

  it("puts Create Note above runs that only share a word start with it, three runs at most", () => {
    // The screenshot case: "not" hit "Notification…" runs and "Create Note" equally, and the runs won.
    const noisy = [1, 2, 3, 4].map((issue) => ({ repo: "o/r", issue, title: `Notification drawer part ${issue}`, statusWord: "Working" }));
    const items = buildCommandSheetItems({ nodes: [], clis: [], factoryRuns: noisy, onAddFactoryRun: vi.fn() });
    const rows = filterCommandSheetItems(items, "not", () => {});
    expect(rows[0].title).toBe("Create Note");
    const runRows = rows.filter((r) => r.group === "factory");
    expect(runRows).toHaveLength(3);
    expect(runRows[0].more).toBe(1);
    expect(rows[rows.length - 1].group).toBe("send");
  });

  it("shows nothing when the canvas cannot place a run", () => {
    expect(factoryRows(buildCommandSheetItems({ nodes: [], clis: [], factoryRuns: runs }))).toEqual([]);
  });
});
