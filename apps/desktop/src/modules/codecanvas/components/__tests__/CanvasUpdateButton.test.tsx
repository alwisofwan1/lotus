import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasControlCluster } from "../CanvasControlCluster";
import { resetAppUpdateForTest } from "@/modules/lotus-settings/services/app-update";
import { resetCliUpdatesForTest } from "@/modules/lotus-settings/services/cli-updates";

const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@/modules/lotus-settings/lotus-settings-context", async (load) => ({
  ...(await load<object>()),
  useLotusSettings: () => ({ open: false, openSettings, closeSettings: vi.fn() }),
}));

const nav = { projects: [], activeProjectId: null, fallbackName: "/repo", onSelectProject: vi.fn(), onOpenCanvases: vi.fn(), onOpenSettings: vi.fn(), onNewProject: vi.fn(), onCloseProject: vi.fn(), onToggleDock: vi.fn() };
const codex = { id: "codex", name: "Codex", path: "/x", current: "1", latest: "2", state: "update-available" as const, updater: null, command: "codex update", canRun: true };

afterEach(() => {
  resetAppUpdateForTest();
  resetCliUpdatesForTest();
});

describe("updates in the Canvas Top Bar", () => {
  it("shows nothing until a new Lotus is downloaded, then one button beside the Dock", () => {
    resetAppUpdateForTest({ phase: "downloading", version: "0.27.0" });
    const { container } = render(<CanvasControlCluster nav={nav} />);
    expect(screen.queryByRole("button", { name: /update/i })).toBeNull();

    act(() => resetAppUpdateForTest({ phase: "ready", version: "0.27.0" }));
    const end = within(container.querySelector(".canvas-cc-end") as HTMLElement);
    expect(end.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Restart to update to 0.27.0", "Show the Dock"]);
  });

  it("cannot be pressed twice while Lotus restarts", () => {
    resetAppUpdateForTest({ phase: "installing", version: "0.27.0" });
    render(<CanvasControlCluster nav={nav} />);
    const button = screen.getByRole("button", { name: /Restart to update/ });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Restarting…");
  });

  it("opens Settings on the agents from the agent updates, like Chat and Code", () => {
    resetCliUpdatesForTest({ items: [codex] });
    render(<CanvasControlCluster nav={nav} />);
    fireEvent.click(screen.getByRole("button", { name: "Updates available: Codex" }));
    expect(openSettings).toHaveBeenCalledWith({ section: "agents" });
  });
});
