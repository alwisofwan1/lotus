import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, useStoreApi, type Node, type NodeProps } from "@xyflow/react";
import { useEffect } from "react";
import { FrameNode } from "../FrameNode";
import { FrameActionsContext, type FrameActions } from "../frame-actions-context";
import { canvasSpaceFocusStore } from "../../../services/canvas-space-focus-store";
import { canvasFrameOverviewStore } from "../../../services/canvas-frame-overview-store";

const member = (id: string): Node => ({ id, type: "agent", position: { x: 0, y: 0 }, data: { frameId: "F" } });

function Zoom({ zoom }: { zoom: number }) {
  const store = useStoreApi();
  useEffect(() => store.setState({ transform: [0, 0, zoom] }), [store, zoom]);
  return null;
}

function renderSpace({ members = [] as Node[], zoom = 0.5, board = false } = {}) {
  const actions: FrameActions = {
    rename: vi.fn(), recolor: vi.fn(), fit: vi.fn(), deleteKeepMembers: vi.fn(), requestDeleteWithContents: vi.fn(), spawn: vi.fn(),
  };
  const props = { id: "F", data: { title: "Review", colorId: "moss", board }, selected: false, width: 1200, height: 700, dragging: false } as unknown as NodeProps;
  render(
    <ReactFlowProvider initialNodes={members}>
      <Zoom zoom={zoom} />
      <FrameActionsContext.Provider value={actions}>
        <FrameNode {...props} />
      </FrameActionsContext.Provider>
    </ReactFlowProvider>,
  );
  return actions;
}

const focusF = () => act(() => canvasSpaceFocusStore.enter("c1", "F", { x: 0, y: 0, zoom: 1 }));
const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = window) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
  });

afterEach(() => {
  act(() => {
    canvasSpaceFocusStore.reset();
    canvasFrameOverviewStore.close();
  });
});

describe("empty Space in Focus", () => {
  it("says so in the middle of the Space, counter-scaled to the zoom", () => {
    renderSpace();
    focusF();
    const card = screen.getByTestId("space-empty-state");
    expect(card.textContent).toContain("Review is empty");
    expect(card.style.transform).toContain("scale(2)");
    expect(screen.getAllByRole("button", { name: /^New / })).toHaveLength(6);
  });

  it("is not shown on the board, in the Overview, or once the Space holds something", () => {
    renderSpace();
    expect(screen.queryByTestId("space-empty-state")).toBeNull();
    act(() => canvasFrameOverviewStore.open({}, null, false, "F"));
    expect(screen.queryByTestId("space-empty-state")).toBeNull();
  });

  it("an empty Board stays clean: no placeholder", () => {
    renderSpace({ board: true });
    focusF();
    expect(screen.queryByTestId("space-empty-state")).toBeNull();
  });

  it("a Space with members shows no empty state", () => {
    renderSpace({ members: [member("a")] });
    focusF();
    expect(screen.queryByTestId("space-empty-state")).toBeNull();
  });

  it("a tile adds that item to the Space", () => {
    const actions = renderSpace();
    focusF();
    fireEvent.click(screen.getByRole("button", { name: "New agent" }));
    expect(actions.spawn).toHaveBeenCalledWith("F", "agent");
  });

  it("keys 1–6 add the matching tile, but not with a modifier or while typing", () => {
    const actions = renderSpace();
    focusF();
    key("1");
    expect(actions.spawn).toHaveBeenLastCalledWith("F", "terminal");
    key("5");
    expect(actions.spawn).toHaveBeenLastCalledWith("F", "context");
    expect(actions.spawn).toHaveBeenCalledTimes(2);

    key("2", { metaKey: true });
    key("2", { ctrlKey: true });
    const field = document.createElement("input");
    document.body.appendChild(field);
    key("2", {}, field);
    field.remove();
    expect(actions.spawn).toHaveBeenCalledTimes(2);
  });

  it("/ or Search opens the full Add panel", () => {
    renderSpace();
    focusF();
    key("/");
    expect(screen.getByRole("textbox", { name: "Search, or type a URL" })).toBeInTheDocument();
  });
});
