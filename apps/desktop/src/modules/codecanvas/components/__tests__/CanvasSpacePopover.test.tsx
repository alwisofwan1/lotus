import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { CanvasFrameSwitcher } from "../CanvasFrameSwitcher";
import type { SpacePopoverSource } from "../CanvasSpacePopover";
import type { FrameChip } from "../../services/canvas-frame-switcher";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";
import { escapeWasHandled } from "../../services/canvas-escape-layer";
import { buildSpaceSummary } from "../../services/canvas-space-popover";

const chip = (n: number): FrameChip => ({
  frameId: `f${n}`,
  index: n,
  label: String(n),
  name: `Orbit ${n}`,
  status: "idle",
  tone: "idle",
  needsYou: false,
  color: "#A8BB72",
});

const frame = (id: string, title: string, colorId = "iris"): Node =>
  ({ id, type: "frame", position: { x: 0, y: 0 }, data: { title, colorId }, width: 800, height: 600 }) as Node;
const member = (id: string, frameId: string, type = "agent"): Node =>
  ({ id, type, position: { x: 10, y: 10 }, data: { frameId } }) as Node;

const nodes: Node[] = [frame("f1", "Orbit 1", "moss"), frame("f2", "Orbit 2"), member("a1", "f1"), member("a2", "f1"), member("t1", "f1", "terminal")];

function source(extra: Partial<SpacePopoverSource> = {}): SpacePopoverSource {
  return {
    nodes,
    snapshots: [
      { id: "a1", name: "Nova", status: "running" },
      { id: "a2", name: "Vega", status: "needs-you" },
      { id: "zz", name: "Elsewhere", status: "idle" },
    ],
    actions: { rename: vi.fn(), recolor: vi.fn() },
    ...extra,
  };
}

function renderSwitcher(space: SpacePopoverSource, onGoToFrame = vi.fn()) {
  render(
    <CanvasFrameSwitcher chips={[chip(1), chip(2)]} overflow={[]} activeFrameId="f1" onGoToFrame={onGoToFrame} onCreateFrame={vi.fn()} space={space} />,
  );
  return { onGoToFrame, pill: () => screen.getByRole("button", { name: /^Orbit 1/ }) };
}

const enterFocus = (id: string) =>
  act(() => {
    canvasSpaceFocusStore.enter("canvas-1", id, null);
  });

afterEach(() => {
  act(() => {
    canvasSpaceFocusStore.clear();
  });
});

describe("Space popover in the Top Bar", () => {
  it("outside Focus the pill still flies, and no popover opens", () => {
    const { onGoToFrame, pill } = renderSwitcher(source());
    fireEvent.click(pill());
    expect(onGoToFrame).toHaveBeenCalledWith("f1");
    expect(screen.queryByTestId("space-popover")).toBeNull();
  });

  it("in Focus the focused pill toggles the popover instead of flying; other pills still fly", () => {
    const { onGoToFrame, pill } = renderSwitcher(source());
    enterFocus("f1");
    fireEvent.click(pill());
    expect(onGoToFrame).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Space Orbit 1" })).toBeInTheDocument();
    expect(pill()).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(pill());
    expect(screen.queryByTestId("space-popover")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Orbit 2/ }));
    expect(onGoToFrame).toHaveBeenCalledWith("f2");
  });

  it("closes when Focus ends and does not come back by itself", () => {
    const { pill } = renderSwitcher(source());
    enterFocus("f1");
    fireEvent.click(pill());
    act(() => {
      canvasSpaceFocusStore.clear();
    });
    expect(screen.queryByTestId("space-popover")).toBeNull();
    enterFocus("f1");
    expect(screen.queryByTestId("space-popover")).toBeNull();
  });

  it("Enter saves the new name and closes", () => {
    const space = source();
    const { pill } = renderSwitcher(space);
    enterFocus("f1");
    fireEvent.click(pill());
    const input = screen.getByLabelText("Space name");
    expect(input).toHaveValue("Orbit 1");
    fireEvent.change(input, { target: { value: "  Acme launch " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(space.actions.rename).toHaveBeenCalledWith("f1", "Acme launch");
    expect(screen.queryByTestId("space-popover")).toBeNull();
  });

  it("Esc in the name field drops the edit, keeps the popover, and never reaches Space Focus", () => {
    const space = source();
    const { pill } = renderSwitcher(space);
    enterFocus("f1");
    fireEvent.click(pill());
    const input = screen.getByLabelText("Space name");
    input.focus();
    fireEvent.change(input, { target: { value: "Draft" } });
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      input.dispatchEvent(esc);
    });
    expect(escapeWasHandled(esc)).toBe(true);
    expect(input).toHaveValue("Orbit 1");
    expect(screen.getByTestId("space-popover")).toBeInTheDocument();
    expect(space.actions.rename).not.toHaveBeenCalled();
    expect(canvasSpaceFocusStore.get().frameId).toBe("f1");
    // A second Esc closes the popover, still without leaving Focus.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(screen.queryByTestId("space-popover")).toBeNull();
    expect(canvasSpaceFocusStore.get().frameId).toBe("f1");
  });

  it("a click outside closes it and keeps a typed name", () => {
    const space = source();
    const { pill } = renderSwitcher(space);
    enterFocus("f1");
    fireEvent.click(pill());
    fireEvent.change(screen.getByLabelText("Space name"), { target: { value: "Acme" } });
    fireEvent.pointerDown(document.body);
    expect(space.actions.rename).toHaveBeenCalledWith("f1", "Acme");
    expect(screen.queryByTestId("space-popover")).toBeNull();
  });

  it("offers the six Space colours, marks the current one, and recolours through the frame action", () => {
    const space = source();
    const { pill } = renderSwitcher(space);
    enterFocus("f1");
    fireEvent.click(pill());
    const swatches = screen.getAllByRole("button", { name: /^(Iris|Moss|Rose|Orchid|Mist|Stone)$/ });
    expect(swatches).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Moss" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Rose" }));
    expect(space.actions.recolor).toHaveBeenCalledWith("f1", "rose");
    expect(screen.getByTestId("space-popover")).toBeInTheDocument();
  });

  it("summarises members and the Space's own agents with their status", () => {
    const { pill } = renderSwitcher(source());
    enterFocus("f1");
    fireEvent.click(pill());
    const summary = screen.getByTestId("space-popover-summary");
    expect(summary).toHaveTextContent("3 nodes · 2 agents");
    expect(summary).toHaveTextContent("needs you");
    const rows = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toEqual(["Novaworking", "Veganeeds you"]);
  });
});

describe("buildSpaceSummary", () => {
  it("reads an empty Space as nodes only, with no agents", () => {
    const s = buildSpaceSummary(nodes, "f2", []);
    expect(s).toMatchObject({ name: "Orbit 2", colorId: "iris", memberCount: 0, headline: "0 nodes", needsYou: false, agents: [] });
  });

  it("uses singular words for one node and one agent", () => {
    const s = buildSpaceSummary([frame("f1", "Solo"), member("a1", "f1")], "f1", [{ id: "a1", name: "Nova", status: "idle" }]);
    expect(s.headline).toBe("1 node · 1 agent");
  });
});
