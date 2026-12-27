import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import type { PtySessionController } from "@/lib/pty-session-controller";
import { clearPersistentPtyPoolForTests, createPersistentPty } from "@/lib/pty-session-pool";
import { agentIdentityRegistry } from "../../services/agent-identity-registry";
import { projectVisits } from "../../services/project-visits";
import { agentTurnRegistry } from "../../services/agent-turn-registry";
import { canvasRuntimePaneId } from "../../services/canvas-runtime-scope";
import { CanvasProjectMenu } from "../CanvasProjectMenu";

const proj = (id: string, name: string, extra: Partial<CodeCanvasProjectMeta> = {}): CodeCanvasProjectMeta =>
  ({ id, rootDir: `/Users/dev/work/${name}`, alias: null, position: 0, updatedAt: 0, lastOpenedAt: 0, ...extra });

const projects = [
  proj("p1", "acme-web"),
  proj("p2", "acme-api"),
  proj("p3", "orbit"),
  proj("p4", "edge", { location: { kind: "ssh", host: "10.0.0.1", label: "build-box" } }),
];

async function open(overrides: Partial<React.ComponentProps<typeof CanvasProjectMenu>> = {}) {
  const handlers = { onSelectProject: vi.fn(), onOpenCanvases: vi.fn(), onNewProject: vi.fn(), onCloseProject: vi.fn(), onOpenSettings: vi.fn() };
  render(<CanvasProjectMenu projects={projects} activeProjectId="p3" home="/Users/dev" {...handlers} {...overrides} />);
  await userEvent.click(screen.getByRole("button", { name: "Switch project" }));
  return handlers;
}
const names = () => screen.queryAllByRole("option").map((row) => row.querySelector(".canvas-project-row-name")?.textContent);
const panel = () => screen.queryByRole("dialog", { name: "Projects" });

const PANE = canvasRuntimePaneId("p2", "n1");
afterEach(() => {
  agentTurnRegistry.clear(PANE);
  agentIdentityRegistry.forget(PANE);
  projectVisits.enter("p2");
  clearPersistentPtyPoolForTests();
});

describe("CanvasProjectPanel", () => {
  it("heads with the active project's short path and lists only the others", async () => {
    await open();
    expect(screen.getByText("~/work/orbit")).toBeInTheDocument();
    expect(names()).toEqual(["acme-web", "acme-api", "edge"]);
    expect(screen.getByRole("option", { name: "edge, build-box" })).toBeInTheDocument();
  });

  it("switches by typing: the field has focus, arrows move, Enter opens", async () => {
    const { onSelectProject } = await open();
    expect(screen.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("acme{ArrowDown}");
    expect(names()).toEqual(["acme-web", "acme-api"]);
    expect(screen.getByRole("option", { name: "acme-api" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(onSelectProject).toHaveBeenCalledWith("p2");
    expect(panel()).toBeNull();
  });

  it("says so when nothing matches, and Enter does nothing", async () => {
    const { onSelectProject } = await open();
    await userEvent.keyboard("zzz{Enter}");
    expect(screen.getByText("No project or agent matches “zzz”")).toBeInTheDocument();
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it("Escape closes it, returns focus, and does not reach the canvas behind", async () => {
    await open();
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    await userEvent.keyboard("{Escape}");
    window.removeEventListener("keydown", behind);
    expect(panel()).toBeNull();
    expect(screen.getByRole("button", { name: "Switch project" })).toHaveFocus();
    expect(behind).not.toHaveBeenCalled();
  });

  // Closing deletes the project's row, and its layout and notes with it: there is no undo.
  it("asks before closing another project, then stays open", async () => {
    const { onCloseProject, onSelectProject } = await open();
    await userEvent.click(screen.getByRole("button", { name: "Close acme-web" }));
    expect(onCloseProject).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(names()).toContain("acme-web");

    await userEvent.click(screen.getByRole("button", { name: "Close acme-web" }));
    await userEvent.click(screen.getByRole("button", { name: "Close project" }));
    expect(onCloseProject).toHaveBeenCalledExactlyOnceWith("p1");
    expect(onSelectProject).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
  });

  it("shows what the agents of a project off screen do, from its live panes' hook facts", async () => {
    createPersistentPty(PANE, "canvas:p2", { abort: vi.fn() } as unknown as PtySessionController);
    agentTurnRegistry.record({ paneId: PANE, turn: "running", atMs: Date.now() - 1000 });
    await open();
    expect(screen.getByRole("option", { name: "acme-api, 1 working" })).toBeInTheDocument();
    act(() => agentTurnRegistry.record({ paneId: PANE, turn: "needs-input", atMs: Date.now() }));
    expect(screen.getByRole("option", { name: "acme-api, Needs you" })).toBeInTheDocument();
  });

  const liveAgent = (turn: string, atMs = Date.now()) => {
    createPersistentPty(PANE, "canvas:p2", { abort: vi.fn() } as unknown as PtySessionController);
    agentIdentityRegistry.record(PANE, { name: "Nia", nodeId: "n1", projectId: "p2" });
    agentTurnRegistry.record({ paneId: PANE, turn, atMs });
  };

  it("puts the project whose agent asks on top, and Enter lands on that agent", async () => {
    liveAgent("needs-input");
    const { onSelectProject } = await open();
    expect(names()).toEqual(["acme-api", "acme-web", "edge"]);
    expect(screen.getByRole("option", { name: "acme-api, Nia needs you" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(onSelectProject).toHaveBeenCalledWith("p2", "n1");
  });

  it("says so on the closed trigger, for another project only", () => {
    liveAgent("needs-input");
    const props = { projects, onSelectProject: vi.fn(), onOpenCanvases: vi.fn(), onNewProject: vi.fn(), onCloseProject: vi.fn() };
    const { rerender } = render(<CanvasProjectMenu {...props} activeProjectId="p3" />);
    const trigger = screen.getByRole("button", { name: "Switch project" });
    expect(trigger).toHaveAttribute("title", "An agent needs you in acme-api");
    rerender(<CanvasProjectMenu {...props} activeProjectId="p2" />);
    expect(trigger).toHaveAttribute("title", "/Users/dev/work/acme-api");
  });

  it("changes a status under the pointer but moves no row until it is opened again", async () => {
    await open();
    act(() => liveAgent("running"));
    expect(screen.getByRole("option", { name: "acme-api, Nia working" })).toBeInTheDocument();
    expect(names()).toEqual(["acme-web", "acme-api", "edge"]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Switch project" }));
    expect(names()).toEqual(["acme-api", "acme-web", "edge"]);
  });

  it("marks an agent that finished after its project was left, not one seen finishing", async () => {
    liveAgent("idle", 1_000);
    projectVisits.leave("p2", 2_000);
    await open();
    expect(screen.getByRole("option", { name: "acme-api" })).toBeInTheDocument();
    act(() => agentTurnRegistry.record({ paneId: PANE, turn: "idle", atMs: 3_000 }));
    expect(screen.getByRole("option", { name: "acme-api, Nia finished" })).toBeInTheDocument();
  });

  it("finds a project by its agent's name and opens it there", async () => {
    liveAgent("idle");
    const { onSelectProject } = await open();
    await userEvent.keyboard("ni");
    expect(screen.getByRole("option", { name: "acme-api, Go to Nia" })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onSelectProject).toHaveBeenCalledWith("p2", "n1");
  });

  it("folds projects unused for 30 days, and search still finds them", async () => {
    const day = 24 * 60 * 60_000;
    const used = (id: string, name: string, days: number) => proj(id, name, { lastOpenedAt: Date.now() - days * day - 1000 });
    await open({ projects: [used("p1", "ancient", 40), used("p2", "older-one", 3), used("p3", "orbit", 0), used("p4", "newer-one", 1)] });
    expect(names()).toEqual(["newer-one", "older-one"]);
    expect(screen.getByRole("option", { name: "newer-one, 1d" })).toBeInTheDocument();
    await userEvent.keyboard("anc");
    expect(names()).toEqual(["ancient"]);
    await userEvent.clear(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("button", { name: "1 older project" }));
    expect(names()).toEqual(["newer-one", "older-one", "ancient"]);
  });

  it("renames and copies the path of the active project; Escape leaves the name alone", async () => {
    const onRenameProject = vi.fn();
    const onCopyProjectPath = vi.fn();
    await open({ onRenameProject, onCopyProjectPath });
    const more = () => userEvent.click(screen.getByRole("button", { name: "More project actions" }));
    await more();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
    expect(onCopyProjectPath).toHaveBeenCalledWith("p3");
    await more();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    // Without it the Canvas Escape hotkey blurs the field first, and a blur saves.
    expect(screen.getByRole("textbox", { name: "Project name" })).toHaveAttribute("data-own-escape");
    await userEvent.keyboard("nope{Escape}");
    expect(onRenameProject).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
    await more();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    await userEvent.keyboard("Orbit 2{Enter}");
    expect(onRenameProject).toHaveBeenCalledExactlyOnceWith("p3", "Orbit 2");
  });

  it("claims nothing for a pane whose process is gone", async () => {
    agentTurnRegistry.record({ paneId: PANE, turn: "running", atMs: Date.now() });
    await open();
    expect(screen.getByRole("option", { name: "acme-api" })).toBeInTheDocument();
  });

  it("closes on a control portalled in from another component, after that control ran", async () => {
    vi.useFakeTimers();
    try {
      let slot: HTMLElement | null = null;
      render(<CanvasProjectMenu projects={projects} activeProjectId="p3" onSelectProject={vi.fn()} onOpenCanvases={vi.fn()} onNewProject={vi.fn()} onCloseProject={vi.fn()} extraRowsSlot={(el) => { slot = el ?? slot; }} />);
      fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
      const tool = document.createElement("button");
      tool.setAttribute("data-project-panel-dismiss", "");
      slot!.append(tool);
      fireEvent.click(tool);
      expect(panel()).not.toBeNull();
      act(() => vi.runAllTimers());
      expect(panel()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets only the list shrink, so no action is squeezed or cut off", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/canvas/project-menu.css"), "utf8");
    expect(css).toMatch(/\.canvas-project-panel > \* \{ flex: none; \}/);
    expect(css).toMatch(/\.canvas-project-panel > \.canvas-project-list \{ flex: 0 1 auto; min-height: 0;[^}]*overflow-y: auto/);
  });
});
