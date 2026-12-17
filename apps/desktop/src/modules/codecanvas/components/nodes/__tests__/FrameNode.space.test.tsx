import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, useStoreApi, type Node, type NodeProps } from "@xyflow/react";
import { useEffect } from "react";
import { FrameNode } from "../FrameNode";
import { FrameActionsContext, type FrameActions } from "../frame-actions-context";
import { agentStatusRegistry } from "../../../services/agent-status-registry";
import { canvasSpaceFocusStore } from "../../../services/canvas-space-focus-store";

const member = (id: string): Node => ({ id, type: "agent", position: { x: 0, y: 0 }, data: { frameId: "F" } });

function Zoom({ zoom }: { zoom: number }) {
  const store = useStoreApi();
  useEffect(() => store.setState({ transform: [0, 0, zoom] }), [store, zoom]);
  return null;
}

function renderSpace({ selected = false, zoom = 1, members = [] as Node[] } = {}) {
  const actions: FrameActions = {
    rename: vi.fn(),
    recolor: vi.fn(),
    fit: vi.fn(),
    deleteKeepMembers: vi.fn(),
    requestDeleteWithContents: vi.fn(),
    spawn: vi.fn(),
  };
  const props = { id: "F", data: { title: "Auth", colorId: "moss" }, selected, width: 1200, height: 700, dragging: false } as unknown as NodeProps;
  const view = render(
    <ReactFlowProvider initialNodes={members}>
      <Zoom zoom={zoom} />
      <FrameActionsContext.Provider value={actions}>
        <FrameNode {...props} />
      </FrameActionsContext.Provider>
    </ReactFlowProvider>,
  );
  return { ...view, actions };
}

afterEach(() => {
  for (const s of agentStatusRegistry.list()) agentStatusRegistry.remove(s.id);
});

describe("Space label inside the box", () => {
  it("shows dot, name and 'N nodes' inside the box, with no needs-you pill when all is calm", () => {
    const { container } = renderSpace({ members: [member("a"), member("b")] });
    const label = screen.getByTestId("frame-title-tab");
    expect(label.className).toBe("canvas-frame-label");
    expect(label.querySelector(".canvas-frame-label-dot")).not.toBeNull();
    expect(label.querySelector(".canvas-frame-label-title")?.textContent).toBe("Auth");
    expect(label.querySelector(".canvas-frame-label-meta")?.textContent).toBe("2 nodes");
    expect(screen.queryByTestId("frame-needs-you")).toBeNull();
    expect(container.querySelector(".canvas-frame-node")?.getAttribute("data-needs-you")).toBeNull();
  });

  it("says 'needs you' while a member agent waits for the user, outside the Overview too", () => {
    const { container } = renderSpace({ members: [member("a")] });
    act(() => agentStatusRegistry.publish({ id: "a", name: "Nia", status: "needs-you" }));
    expect(screen.getByTestId("frame-needs-you").textContent).toBe("needs you");
    expect(container.querySelector(".canvas-frame-node")?.getAttribute("data-needs-you")).toBe("true");
    act(() => agentStatusRegistry.publish({ id: "a", name: "Nia", status: "running" }));
    expect(screen.queryByTestId("frame-needs-you")).toBeNull();
  });

  it("renames on double-click and on F2, calling actions.rename on Enter", () => {
    const { actions } = renderSpace();
    fireEvent.keyDown(screen.getByTestId("frame-title-tab"), { key: "F2" });
    const input = screen.getByLabelText("Space name");
    fireEvent.change(input, { target: { value: "Billing" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(actions.rename).toHaveBeenCalledWith("F", "Billing");
    fireEvent.doubleClick(screen.getByTestId("frame-title-tab"));
    expect(screen.getByLabelText("Space name")).toBeTruthy();
  });

  it("the inside '+' opens the add menu", () => {
    const { actions } = renderSpace();
    fireEvent.click(screen.getByRole("button", { name: "Add to Auth" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New agent" }));
    expect(actions.spawn).toHaveBeenCalledWith("F", "agent");
  });
});

describe("Space selection pill", () => {
  it("shows only while the Space is selected and its chrome is drawn (zoomed out)", () => {
    renderSpace({ selected: false, zoom: 0.3 });
    expect(screen.queryByTestId("frame-selection-pill")).toBeNull();
  });

  it("is hidden zoomed in, where a Space draws no chrome", () => {
    renderSpace({ selected: true, zoom: 1 });
    expect(screen.queryByTestId("frame-selection-pill")).toBeNull();
  });

  it("recolours from the inline swatches, the current one checked", () => {
    const { actions } = renderSpace({ selected: true, zoom: 0.3 });
    const pill = screen.getByTestId("frame-selection-pill");
    expect(pill.parentElement).toBe(document.body);
    const swatches = screen.getAllByRole("radio");
    expect(swatches).toHaveLength(6);
    expect(swatches.filter((s) => s.getAttribute("aria-checked") === "true")).toHaveLength(1);
    const other = swatches.find((s) => s.getAttribute("aria-checked") !== "true")!;
    fireEvent.click(other);
    expect(actions.recolor).toHaveBeenCalledWith("F", expect.any(String));
  });

  it("Fit calls actions.fit", () => {
    const { actions } = renderSpace({ selected: true, zoom: 0.3 });
    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(actions.fit).toHaveBeenCalledWith("F");
  });

  it("Focus asks the canvas to focus this Space", () => {
    renderSpace({ selected: true, zoom: 0.3 });
    const asked: string[] = [];
    const off = canvasSpaceFocusStore.onRequest((id) => asked.push(id));
    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    off();
    expect(asked).toEqual(["F"]);
  });

  it("Add ▾ opens the same add menu", () => {
    const { actions } = renderSpace({ selected: true, zoom: 0.3 });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
    expect(screen.getByTestId("frame-add-menu")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "New terminal" }));
    expect(actions.spawn).toHaveBeenCalledWith("F", "terminal");
  });

  it("⋯ offers Rename, Delete Space (keeps nodes) and Delete with contents", () => {
    const { actions } = renderSpace({ selected: true, zoom: 0.3, members: [member("a")] });
    fireEvent.click(screen.getByRole("button", { name: "Auth menu" }));
    const menu = screen.getByTestId("frame-more-menu");
    expect(menu.textContent).toContain("Rename");
    expect(menu.textContent).toContain("Keeps 1 node, loose");
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete Space/ }));
    expect(actions.deleteKeepMembers).toHaveBeenCalledWith("F");
    fireEvent.click(screen.getByRole("button", { name: "Auth menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete with contents…" }));
    expect(actions.requestDeleteWithContents).toHaveBeenCalledWith("F");
  });

  it("⋯ Rename opens the name for typing and hides the pill", () => {
    renderSpace({ selected: true, zoom: 0.3 });
    fireEvent.click(screen.getByRole("button", { name: "Auth menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Rename/ }));
    expect(screen.getByLabelText("Space name")).toBeTruthy();
    expect(screen.queryByTestId("frame-selection-pill")).toBeNull();
  });
});
