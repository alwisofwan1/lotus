import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasControlCluster } from "../CanvasControlCluster";
import { CanvasSpaceFocusAdd } from "../CanvasSpaceFocusAdd";
import { FrameActionsContext, type FrameActions } from "../nodes/frame-actions-context";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";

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
};

function setup() {
  const actions: FrameActions = {
    rename: vi.fn(), recolor: vi.fn(), fit: vi.fn(), deleteKeepMembers: vi.fn(), requestDeleteWithContents: vi.fn(), spawn: vi.fn(),
  };
  render(
    <FrameActionsContext.Provider value={actions}>
      <CanvasControlCluster nav={nav} />
      <CanvasSpaceFocusAdd />
    </FrameActionsContext.Provider>,
  );
  return actions;
}

const focus = (frameId: string) => act(() => canvasSpaceFocusStore.enter("c1", frameId, { x: 0, y: 0, zoom: 0.4 }));
const addButton = () => screen.queryByRole("button", { name: "Add to Space" });
const addMenu = () => screen.queryByRole("menu", { name: "Add to Space" });

afterEach(() => {
  act(() => canvasSpaceFocusStore.clear());
});

describe("Top Bar Add in Space Focus", () => {
  it("is not there on the board", () => {
    setup();
    expect(addButton()).toBeNull();
  });

  it("sits in the Focus slot while focused and opens the Space add menu under itself", () => {
    setup();
    focus("f2");
    const button = addButton()!;
    expect(screen.getByTestId("space-focus-slot")).toContainElement(button);
    fireEvent.click(button);
    expect(addMenu()).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "New agent" })).toBeInTheDocument();
  });

  it("a choice spawns into the Space in Focus and closes the menu", () => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    fireEvent.click(screen.getByRole("menuitem", { name: "New agent" }));
    expect(actions.spawn).toHaveBeenCalledWith("f2", "agent");
    expect(addMenu()).toBeNull();
  });

  it("follows a Space switch while focused", () => {
    const actions = setup();
    focus("f2");
    act(() => canvasSpaceFocusStore.follow("f3"));
    fireEvent.click(addButton()!);
    fireEvent.click(screen.getByRole("menuitem", { name: "New terminal" }));
    expect(actions.spawn).toHaveBeenCalledWith("f3", "terminal");
  });

  it("a second press on the button closes the menu instead of reopening it", () => {
    setup();
    focus("f2");
    const button = addButton()!;
    fireEvent.click(button);
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(addMenu()).toBeNull();
  });

  it("leaving Focus takes the button and an open menu away; coming back starts closed", () => {
    setup();
    focus("f2");
    fireEvent.click(addButton()!);
    act(() => canvasSpaceFocusStore.clear());
    expect(addButton()).toBeNull();
    expect(addMenu()).toBeNull();
    focus("f2");
    expect(addButton()).toBeInTheDocument();
    expect(addMenu()).toBeNull();
  });
});
