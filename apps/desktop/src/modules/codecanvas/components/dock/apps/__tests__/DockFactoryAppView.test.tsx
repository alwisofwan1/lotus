import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { groupFactoryRuns, type FactoryNewRunSource, type FactoryRunRow } from "@/modules/factory";
import { DockFactoryAppView } from "../DockFactoryAppView";
import { factoryRowMeta, factoryStep, filterFactoryRows } from "../dock-factory-model";

// The sheet and the Agents view have their own suites; here they only need to be reachable.
vi.mock("@/modules/factory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/factory")>()),
  FactoryNewRunSheet: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="New run">
      <button type="button" onClick={onClose}>
        close sheet
      </button>
    </div>
  ),
  FactoryAgentsView: () => <div data-testid="agents-view" />,
}));

function row(issue: number, over: Partial<FactoryRunRow> = {}): FactoryRunRow {
  const repo = over.repo ?? "o/r";
  return {
    id: `run-${issue}`,
    projectId: "p",
    repo,
    issue,
    title: `Issue ${issue}`,
    state: "running",
    group: "working",
    startedAt: issue,
    endedAt: null,
    spentUsd: null,
    capUsd: null,
    prUrl: null,
    output: null,
    progress: { stage: "building", attempt: 1, maxAttempts: 2, steps: [] },
    intake: null,
    ticket: { repo, issue, title: `Issue ${issue}`, body: "", account: "me", checkout: "/c", base: "main", implementer: "p1" },
    ...over,
  };
}

const actions = () => ({
  start: vi.fn(async () => "x"),
  raiseCap: vi.fn(async () => 1),
  abort: vi.fn(async () => {}),
  decide: vi.fn(async () => {}),
  openUrl: vi.fn(async () => {}),
  readIssue: vi.fn(async () => null),
});

const runsOf = (rows: FactoryRunRow[]) => ({ rows, groups: groupFactoryRuns(rows), loading: false, error: null });
const newRun = { repos: [{ id: "g1", repo: "o/r" }], issues: () => [], presets: async () => [], start: async () => [] } as unknown as FactoryNewRunSource;

const working = row(1);
const waiting = row(2, { state: "check-failed", group: "needs-you", progress: { stage: "checking", attempt: 2, maxAttempts: 2, steps: [] } });
const merged = row(3, { state: "merged", group: "done", prUrl: "https://github.com/o/r/pull/9", progress: { stage: "draft-pr", attempt: 1, maxAttempts: 1, steps: [] } });
const other = row(4, { repo: "o/x" });

const rowTitles = () => screen.queryAllByText(/^#\d · Issue \d$/).map((node) => node.textContent);

describe("DockFactoryAppView", () => {
  beforeEach(() => window.localStorage.clear());

  it("lists runs by state with step, stage strip and pill; Active hides ended runs until the chip goes", () => {
    render(<DockFactoryAppView runs={runsOf([working, waiting, merged])} actions={actions()} now={10} />);
    expect(screen.getByRole("region", { name: "Needs you" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Working" })).toBeTruthy();
    expect(rowTitles()).toEqual(["#2 · Issue 2", "#1 · Issue 1"]);
    expect(screen.getByText("step 4 of 7")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Build, step 4 of 7" })).toBeTruthy();
    expect(screen.getByText("See why")).toBeTruthy();
    expect(screen.getByText("3 runs · 1 needs you")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove filter Active" }));
    expect(rowTitles()).toEqual(["#2 · Issue 2", "#1 · Issue 1", "#3 · Issue 3"]);
    expect(screen.getByText("Merged")).toBeTruthy();
  });

  it("filters by the menu's chip and by search text", () => {
    render(<DockFactoryAppView runs={runsOf([working, waiting, merged])} actions={actions()} now={10} />);
    fireEvent.click(screen.getByRole("button", { name: "Filter runs" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Needs you/ }));
    expect(rowTitles()).toEqual(["#2 · Issue 2"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove filter Needs you" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "issue 3" } });
    expect(rowTitles()).toEqual(["#3 · Issue 3"]);
  });

  it("opens a run's detail over the list, and Back returns", () => {
    render(<DockFactoryAppView runs={runsOf([working, waiting])} actions={actions()} now={10} />);
    fireEvent.click(screen.getByText("#2 · Issue 2"));
    const detail = screen.getByRole("region", { name: "Factory item" });
    expect(within(detail).getByRole("heading", { name: "#2 Issue 2" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Try again" })).toBeTruthy();
    fireEvent.click(within(detail).getByRole("button", { name: "Factory" }));
    expect(screen.queryByRole("heading", { name: "#2 Issue 2" })).toBeNull();
  });

  it("focusKey opens that run directly and lets go of a repo scope that hides it", () => {
    window.localStorage.setItem("lotus.factory.repo-filter.runs", "o/x");
    const { rerender } = render(<DockFactoryAppView runs={runsOf([working, other])} actions={actions()} now={10} focusKey="factory:o/r#1" />);
    expect(screen.getByRole("heading", { name: "#1 Issue 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /All runs/, expanded: false })).toBeTruthy();
    rerender(<DockFactoryAppView runs={runsOf([working, other])} actions={actions()} now={10} focusKey="factory:o/x#4" />);
    expect(screen.getByRole("heading", { name: "#4 Issue 4" })).toBeTruthy();
  });

  it("the scope narrows to one repo and shows the Chief of Staff's inbox", () => {
    const flagged = row(5, {
      state: "paused",
      group: "needs-you",
      chief: { open: ["paused-at-cap"], log: [{ at: 1, signal: "paused-at-cap", raised: true, text: "Paused at the cap of $5" }] },
    });
    render(<DockFactoryAppView runs={runsOf([working, other, flagged])} actions={actions()} now={10} onOpenTasks={vi.fn()} />);
    // Two repos: each row names its repo.
    expect(screen.getAllByText("o/r").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /All runs/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /o\/x/ }));
    expect(rowTitles()).toEqual(["#4 · Issue 4"]);

    fireEvent.click(screen.getByRole("button", { name: /o\/x/ }));
    expect(screen.getByRole("menuitemradio", { name: "Open Tasks" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Chief of Staff/ }));
    fireEvent.click(screen.getByText("#5 · Issue 5"));
    const detail = screen.getByRole("region", { name: "Factory item" });
    expect(within(detail).getAllByText("Paused at the cap of $5").length).toBeGreaterThan(0);
    expect(within(detail).getByRole("button", { name: "Raise cap" })).toBeTruthy();
  });

  it("New run opens the sheet, also once per ⌘K request", () => {
    const { rerender } = render(<DockFactoryAppView runs={runsOf([working])} actions={actions()} now={10} newRun={newRun} />);
    fireEvent.click(screen.getByRole("button", { name: "New run" }));
    fireEvent.click(screen.getByRole("button", { name: "close sheet" }));
    expect(screen.queryByRole("dialog", { name: "New run" })).toBeNull();
    rerender(<DockFactoryAppView runs={runsOf([working])} actions={actions()} now={10} newRun={newRun} newRunRequest={1} />);
    expect(screen.getByRole("dialog", { name: "New run" })).toBeTruthy();
  });

  it("Agents shows each repo's factory, or the way to Tasks without a source", () => {
    const openTasks = vi.fn();
    const { rerender } = render(<DockFactoryAppView runs={runsOf([])} actions={actions()} now={10} onOpenTasks={openTasks} />);
    expect(screen.getByText("No Factory runs yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Tasks" }));
    expect(openTasks).toHaveBeenCalled();
    rerender(<DockFactoryAppView runs={runsOf([])} actions={actions()} now={10} agents={{ repos: [] } as never} />);
    expect(screen.getByTestId("agents-view")).toBeTruthy();
  });

  it("a row's hover buttons open its PR and its ticket", () => {
    const a = actions();
    render(<DockFactoryAppView runs={runsOf([merged])} actions={a} now={10} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove filter Active" }));
    fireEvent.click(screen.getByRole("button", { name: "Open pull request" }));
    fireEvent.click(screen.getByRole("button", { name: "Open ticket" }));
    expect(a.openUrl.mock.calls).toEqual([["https://github.com/o/r/pull/9"], ["https://github.com/o/r/issues/3"]]);
  });
});

describe("dock-factory-model", () => {
  it("names the step a run is on, and every stage done once its PR opened", () => {
    expect(factoryStep(working)).toMatchObject({ n: 4, of: 7, label: "Build" });
    expect(factoryStep(merged)).toMatchObject({ n: 7, of: 7 });
    expect(factoryStep(row(9, { progress: null }))).toBeNull();
    expect(factoryRowMeta(waiting)).toEqual(["The check failed", "Check · step 5 of 7"]);
  });

  it("Done keeps ended runs, merged or stopped", () => {
    const stopped = row(6, { state: "stopped", group: "stopped" });
    expect(filterFactoryRows([working, merged, stopped], { filter: "done", repo: null, query: "" }).map((r) => r.issue)).toEqual([3, 6]);
  });
});
