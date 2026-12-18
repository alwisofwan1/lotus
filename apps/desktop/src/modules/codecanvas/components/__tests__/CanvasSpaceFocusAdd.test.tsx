import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasControlCluster } from "../CanvasControlCluster";
import { CanvasSpaceFocusAdd } from "../CanvasSpaceFocusAdd";
import { FrameActionsContext, type FrameActions } from "../nodes/frame-actions-context";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";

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
const addMenu = () => screen.queryByRole("dialog", { name: "Add to Space" });

afterEach(() => {
  act(() => {
    canvasSpaceFocusStore.clear();
    canvasFrameOverviewStore.close();
  });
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
    expect(screen.getByRole("button", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New agent" })).toBeInTheDocument();
  });

  it("a choice spawns into the Space in Focus and closes the menu", () => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    fireEvent.click(screen.getByRole("button", { name: "New agent" }));
    expect(actions.spawn).toHaveBeenCalledWith("f2", "agent");
    expect(addMenu()).toBeNull();
  });

  it.each([
    ["New note", "note"],
    ["New browser", "browser"],
    ["New context", "context"],
  ] as const)("the menu also adds a %s pane to the Space in Focus", (name, kind) => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(actions.spawn).toHaveBeenCalledWith("f2", kind);
    expect(addMenu()).toBeNull();
  });

  it("opens with the search field focused; typing filters the tiles and ↵ adds the first match", () => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    const field = screen.getByRole("textbox", { name: "Search, or type a URL" });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "shell" } });
    expect(screen.getByRole("button", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New agent" })).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(actions.spawn).toHaveBeenCalledWith("f2", "terminal");
    expect(addMenu()).toBeNull();
  });

  it("an address + ↵ opens a browser on it in the Space in Focus", () => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    const field = screen.getByRole("textbox", { name: "Search, or type a URL" });
    fireEvent.change(field, { target: { value: "localhost:3000" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(actions.spawn).toHaveBeenCalledWith("f2", "browser", { url: "http://localhost:3000" });
  });

  it("says so when nothing matches, and ↵ then adds nothing", () => {
    const actions = setup();
    focus("f2");
    fireEvent.click(addButton()!);
    const field = screen.getByRole("textbox", { name: "Search, or type a URL" });
    fireEvent.change(field, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing to add by that name.")).toBeInTheDocument();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(actions.spawn).not.toHaveBeenCalled();
  });

  it("follows a Space switch while focused", () => {
    const actions = setup();
    focus("f2");
    act(() => canvasSpaceFocusStore.follow("f3"));
    fireEvent.click(addButton()!);
    fireEvent.click(screen.getByRole("button", { name: "New terminal" }));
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

describe("Top Bar Add in the Overview", () => {
  it("stays in place, disabled, when the Overview was opened from a Space", () => {
    setup();
    focus("f2");
    act(() => {
      canvasFrameOverviewStore.open({}, null, false, "f2");
      canvasSpaceFocusStore.clear();
    });
    const button = addButton()!;
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(addMenu()).toBeNull();
  });

  it("is not there in an Overview opened from the plain board", () => {
    setup();
    act(() => canvasFrameOverviewStore.open({}, null, false, null));
    expect(addButton()).toBeNull();
  });

  it("is enabled again once the Space is re-entered", () => {
    setup();
    act(() => canvasFrameOverviewStore.open({}, null, false, "f2"));
    expect(addButton()).toBeDisabled();
    act(() => canvasFrameOverviewStore.close());
    focus("f2");
    expect(addButton()).toBeEnabled();
  });
});
