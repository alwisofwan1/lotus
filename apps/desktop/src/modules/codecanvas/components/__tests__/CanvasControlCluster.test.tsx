import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CanvasControlCluster } from "../CanvasControlCluster";
import { CanvasTopBar } from "../CanvasTopBar";

const chip = (n: number) => ({
  frameId: `f${n}`, index: n, label: String(n), name: `Space ${n}`, status: "idle" as const, tone: "idle" as const, needsYou: false, color: "#9F95EC",
});
const frameSwitcher = { chips: [chip(1), chip(2)], overflow: [], onGoToFrame: vi.fn(), onCreateFrame: vi.fn(), activeFrameId: "f1" };
const nav = {
  projects: [],
  activeProjectId: null,
  fallbackName: "/repo",
  onSelectProject: vi.fn(),
  onOpenCanvases: vi.fn(),
  onOpenSettings: vi.fn(),
  onNewProject: vi.fn(),
  onCloseProject: vi.fn(),
  onToggleDock: vi.fn(),
  onToggleFrameOverview: vi.fn(),
};

describe("CanvasControlCluster — the Top Bar's three zones", () => {
  it("puts the project left, the Spaces and Overview in the centre, the Dock right", () => {
    const { container } = render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    const start = container.querySelector(".canvas-cc-start") as HTMLElement;
    const center = container.querySelector(".canvas-cc-center") as HTMLElement;
    const end = container.querySelector(".canvas-cc-end") as HTMLElement;
    expect(within(start).getByRole("button", { name: "Switch project" })).toBeInTheDocument();
    expect(within(center).getByTestId("frame-switcher")).toBeInTheDocument();
    expect(within(center).getByRole("button", { name: "Overview of all Spaces" })).toBeInTheDocument();
    expect(within(end).getByRole("button", { name: "Show the Dock" })).toBeInTheDocument();
  });

  it("draws no Settings, Home or Overview tile of its own: they live in the project menu and the switcher", () => {
    render(<CanvasControlCluster nav={nav} frameSwitcher={frameSwitcher} />);
    expect(screen.queryByRole("button", { name: "Canvas settings" })).toBeNull();
    expect(screen.queryByRole("link", { name: /home/i })).toBeNull();
    expect(screen.getAllByRole("button", { name: /overview/i })).toHaveLength(1);
  });

  it("offers Canvas settings and Lotus Home in the project menu", () => {
    const onOpenSettings = vi.fn();
    render(<CanvasControlCluster nav={{ ...nav, onOpenSettings }} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
    expect(screen.getByRole("link", { name: "Lotus Home" })).toHaveAttribute("href", "/");
    fireEvent.click(screen.getByRole("button", { name: "Canvas settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Projects" })).toBeNull();
  });

  it("wires the Dock and reflects its pressed state", () => {
    const onToggleDock = vi.fn();
    render(<CanvasControlCluster nav={{ ...nav, onToggleDock, dockOpen: true, dockChord: "⌘B" }} />);
    const dock = screen.getByRole("button", { name: "Hide the Dock" });
    expect(dock).toHaveAttribute("aria-pressed", "true");
    expect(dock).toHaveAttribute("title", "Dock · on · ⌘B");
    fireEvent.click(dock);
    expect(onToggleDock).toHaveBeenCalledOnce();
  });

  it("badges the Dock with the sum of what waits, and names each app in the tooltip", () => {
    const dockWaiting = [
      { app: "automation" as const, label: "Automation", count: 2 },
      { app: "automation" as const, label: "Tasks", count: 1 },
    ];
    render(<CanvasControlCluster nav={{ ...nav, dockWaiting, dockChord: "⌘B" }} />);
    const dock = screen.getByRole("button", { name: "Show the Dock, 3 waiting" });
    expect(dock).toHaveTextContent("3");
    expect(dock).toHaveAttribute("title", "Dock · Automation 2 · Tasks 1 · ⌘B");
  });

  it("shows no badge when nothing waits", () => {
    const { container } = render(<CanvasControlCluster nav={nav} />);
    expect(container.querySelector(".canvas-dock-badge")).toBeNull();
  });

  it("renders the project adornment in the project zone", () => {
    const { container } = render(<CanvasControlCluster nav={nav} projectAdornment={<span data-testid="adorn" />} />);
    expect(container.querySelector(".canvas-cc-start")).toContainElement(screen.getByTestId("adorn"));
  });
});

describe("CanvasTopBar", () => {
  it("shows the Spaces, Overview and the Dock", () => {
    render(
      <CanvasTopBar
        projectName="/repo"
        onOpenSettings={() => {}}
        frameSwitcher={frameSwitcher}
        dock={{ onToggleDock: () => {} }}
        onToggleFrameOverview={() => {}}
      />,
    );
    expect(screen.getByTestId("frame-switcher")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Overview of all Spaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the Dock" })).toBeInTheDocument();
  });
});
