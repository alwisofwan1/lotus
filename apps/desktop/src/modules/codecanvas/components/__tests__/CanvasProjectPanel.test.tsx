import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import type { PtySessionController } from "@/lib/pty-session-controller";
import { clearPersistentPtyPoolForTests, createPersistentPty } from "@/lib/pty-session-pool";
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
    expect(screen.getByText("No project matches “zzz”")).toBeInTheDocument();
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
