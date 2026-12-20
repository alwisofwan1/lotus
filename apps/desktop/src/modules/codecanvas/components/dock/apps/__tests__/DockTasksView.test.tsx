import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DockTasksView, type DockTasksViewProps } from "../DockTasksView";
import { DEFAULT_LAYOUT } from "@/modules/workspace-shell/services/layout-preferences";
import { LOTUS_VOCABULARY } from "@/modules/tasks/services/task-vocabulary";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { BridgeTask } from "@/modules/codespace/services/bridge/task-store";
import type { TrackerProject, TrackerTask } from "@/modules/tasks/types";

/**
 * Tasks in the Dock's one frame: the sidebar is the scope menu, search and filters are one row,
 * rows are grouped by status, a task opens over the list with Back, and the status line says what
 * the list holds. The board is stubbed; the panels and hooks are the full surface's own.
 */

const NO_VAULT = { path: "", connect: () => {}, disconnect: () => {} };
const lotus: TrackerProject = { id: "ws-1", name: "Lotus", prefix: "LOT", vocabulary: LOTUS_VOCABULARY, color: "#7cc4bd" };
const orbit: TrackerProject = { id: "ws-2", name: "Orbit", prefix: "ORB", vocabulary: LOTUS_VOCABULARY };

const task = (id: string, number: number, title: string, status: TrackerTask["status"], projectId = "ws-1"): TrackerTask => ({
  id,
  projectId,
  number,
  title,
  status,
  priority: "none",
  createdAt: number,
  updatedAt: number,
});
const rows = [
  task("t1", 1, "Connectors: Slack and Notion sources share one picker", "in-progress"),
  task("t2", 2, "Roadmap: close the gap between Canvas and Chat", "todo"),
  task("t3", 3, "Epic: product tour for first-time users", "todo", "ws-2"),
];

const stored = (id: string): BridgeTask => {
  const row = rows.find((r) => r.id === id)!;
  return { id, workspaceId: row.projectId, number: row.number, title: row.title, goal: `Goal of ${id}`, knowledge: "", status: row.status, priority: "none", assignees: [], createdAt: 1, updatedAt: 1 } as unknown as BridgeTask;
};

function boardWith(overrides: Partial<TrackerBoard> = {}): TrackerBoard {
  return {
    projects: [lotus, orbit],
    projectsById: new Map([
      [lotus.id, lotus],
      [orbit.id, orbit],
    ]),
    tasks: rows,
    loading: false,
    error: null,
    refresh: vi.fn(),
    createFromTicket: vi.fn(async () => null),
    createTask: vi.fn(async () => null),
    editTask: vi.fn(async () => null),
    openTask: vi.fn(async (_project: string, id: string) => ({ kind: "task" as const, task: stored(id) })),
    ...overrides,
  };
}

function renderView(overrides: Partial<DockTasksViewProps> = {}) {
  const board = overrides.board ?? boardWith();
  const props: DockTasksViewProps = {
    board,
    activities: new Map(),
    vault: NO_VAULT,
    spawner: null,
    layout: { ...DEFAULT_LAYOUT, taskHideDone: true },
    onLayoutChange: vi.fn(),
    onClose: vi.fn(),
    closedWorkspaceClient: { list: async () => [], move: async () => ({ moved: 0, renumbered: 0 }), ignore: async () => null, unignore: async () => null, remove: async () => null } as never,
    ...overrides,
  };
  const outerKeyDown = vi.fn();
  render(
    <div className="canvas-dock" onKeyDown={outerKeyDown}>
      <DockTasksView {...props} />
    </div>,
  );
  return { props, board, outerKeyDown };
}

const detailRegion = () => document.querySelector<HTMLElement>(".dock-detail")!;
const openScope = () => fireEvent.click(screen.getByRole("button", { name: /All tasks/ }));

describe("DockTasksView", () => {
  it("draws the frame: title, scope with its count, New task, status groups and two-line rows", () => {
    renderView();
    expect(screen.getByRole("heading", { level: 2, name: "Tasks" })).toBeTruthy();
    const scope = screen.getByRole("button", { name: /All tasks/ });
    expect(scope.textContent).toContain("3");
    expect(screen.getByRole("button", { name: "New task" })).toBeTruthy();
    // Two projects in view: each group is named with its project.
    expect(screen.getByRole("region", { name: "Lotus · In Progress" }).textContent).toContain("1");
    const row = screen.getByRole("button", { name: /^Connectors: Slack and Notion/ });
    expect(row.textContent).toContain("LOT-1");
    expect(row.textContent).toContain("Lotus");
    expect(row.textContent).toContain("In Progress");
  });

  it("holds the sidebar in the scope menu, and a project scopes the list", () => {
    renderView();
    openScope();
    const menu = screen.getByRole("menu", { name: "All tasks scope" });
    for (const label of ["All tasks", "Running agents", "Lotus · LOT", "Orbit · ORB", "Add ticket source", "New agent preset", "Obsidian vault…", "From closed workspaces…"]) {
      expect(within(menu).getByRole("menuitemradio", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })).toBeTruthy();
    }
    expect(within(menu).getByRole("group", { name: "Projects" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /Orbit/ }));
    expect(screen.queryByRole("button", { name: /^Connectors: Slack/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Epic: product tour/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Orbit/ }).getAttribute("aria-haspopup")).toBe("menu");
  });

  it("searches, and shows hidden-finished as an Open chip that can be removed", () => {
    const { props } = renderView();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "roadmap" } });
    expect(screen.queryByRole("button", { name: /^Connectors: Slack/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Roadmap/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove filter Open" }));
    expect(props.onLayoutChange).toHaveBeenCalledWith({ taskHideDone: false });
  });

  it("opens a task over the list in its own panel, and Back or Esc returns", async () => {
    const { board, outerKeyDown } = renderView();
    fireEvent.click(screen.getByRole("button", { name: /^Roadmap/ }));
    await waitFor(() => expect(board.openTask).toHaveBeenCalledWith("ws-1", "t2"));
    const region = screen.getByRole("region", { name: "Tasks item" });
    expect(await within(region).findByText("Goal of t2")).toBeTruthy();
    fireEvent.click(within(region).getByRole("button", { name: "Tasks" }));
    expect(detailRegion().hidden).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Roadmap/ }));
    await within(screen.getByRole("region", { name: "Tasks item" })).findByText("Goal of t2");
    fireEvent.keyDown(screen.getByRole("region", { name: "Tasks item" }), { key: "Escape" });
    expect(detailRegion().hidden).toBe(true);
    // Esc stepped back inside the Dock; it did not reach the Dock's own close.
    expect(outerKeyDown).not.toHaveBeenCalled();
  });

  it("opens on the Inbox's task", async () => {
    const { board } = renderView({ initialSelectedTaskId: "t3" });
    await waitFor(() => expect(board.openTask).toHaveBeenCalledWith("ws-2", "t3"));
    expect(await screen.findByText("Goal of t3")).toBeTruthy();
  });

  it("shows a task's node on the canvas from the row's ⋯ and from the open task", async () => {
    const reveal = vi.fn();
    renderView({ canvasTasks: { ids: new Set(["t2"]), reveal } });
    expect(screen.getByRole("button", { name: /^Roadmap/ }).textContent).toContain("on canvas");
    const more = screen.getByLabelText("More: Roadmap: close the gap between Canvas and Chat");
    fireEvent.click(more);
    fireEvent.click(within(more.closest("details")!).getByRole("menuitem", { name: "Show on canvas" }));
    expect(reveal).toHaveBeenCalledWith("t2");

    fireEvent.click(screen.getByRole("button", { name: /^Roadmap/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Show on canvas" }));
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  it("changes a row's status from its ⋯", () => {
    const { board } = renderView();
    const more = screen.getByLabelText("More: Roadmap: close the gap between Canvas and Chat");
    fireEvent.click(more);
    fireEvent.click(within(more.closest("details")!).getByRole("menuitemradio", { name: "Done" }));
    expect(board.editTask).toHaveBeenCalledWith("t2", { status: "complete" });
  });

  it("ticks rows in selection mode and offers the bulk bar", () => {
    renderView();
    fireEvent.click(screen.getByLabelText(/^View:/));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Select tasks" }));
    fireEvent.click(screen.getByRole("button", { name: /^Roadmap/ }));
    expect(document.querySelector(".tk-bulk")?.textContent).toMatch(/1/);
    // A press ticks; it does not open the task.
    expect(detailRegion().hidden).toBe(true);
  });

  it("Start agent opens the task", async () => {
    const { board } = renderView();
    fireEvent.click(screen.getByLabelText("Start agent: Roadmap: close the gap between Canvas and Chat"));
    await waitFor(() => expect(board.openTask).toHaveBeenCalledWith("ws-1", "t2"));
  });

  it("opens the vault and closed-workspaces page from the scope menu", () => {
    renderView();
    openScope();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /From closed workspaces/ }));
    const region = screen.getByRole("region", { name: "Tasks item" });
    expect(within(region).getByRole("heading", { name: "Obsidian vault" })).toBeTruthy();
    expect(within(region).getByRole("heading", { name: "From closed workspaces" })).toBeTruthy();
  });

  it("an Escape a menu answered does not close the Dock", () => {
    const { outerKeyDown } = renderView();
    const view = screen.getByLabelText(/^View:/).closest("details")!;
    fireEvent.click(screen.getByLabelText(/^View:/));
    view.open = true;
    fireEvent.keyDown(view, { key: "Escape" });
    expect(view.open).toBe(false);
    expect(outerKeyDown).not.toHaveBeenCalled();
  });

  it("says what the list holds in the status line", () => {
    renderView();
    expect(screen.getByText("3 shown · 3 open · 0 running")).toBeTruthy();
  });
});
