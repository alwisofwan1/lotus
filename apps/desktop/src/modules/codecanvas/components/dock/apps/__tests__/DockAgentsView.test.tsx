import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { createAgentHeadlineStore } from "../../../../services/agent-headline-store";
import { createAgentStatusRegistry } from "../../../../services/agent-status-registry";
import type { NeedsYouEntry } from "../../../../services/needs-you-queue";
import { DockAgentsView, type DockAgentsViewProps } from "../DockAgentsView";

const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, data, position: { x: 0, y: 0 } }) as unknown as Node;

function view(nodes: Node[], over: Partial<DockAgentsViewProps> = {}) {
  const registry = createAgentStatusRegistry();
  const props: DockAgentsViewProps = {
    nodes,
    onFocusNode: vi.fn(),
    onCloseNode: vi.fn(),
    needsYou: [],
    registry,
    headlines: createAgentHeadlineStore(),
    now: () => 1_000_000,
    ...over,
  };
  return { ...render(<DockAgentsView {...props} />), props, registry };
}

describe("DockAgentsView", () => {
  it("groups the waiting first, then Working and Idle, and counts them in the status line", () => {
    const waiting: NeedsYouEntry = { id: "a3", paneId: "p3", name: "Nia", waitingMs: 60_000, headline: "run migrate" };
    const { registry } = view([node("a1", "agent", { name: "Lyra" }), node("a2", "agent", { name: "Ivo" }), node("a3", "agent", { name: "Nia" })], { needsYou: [waiting] });
    act(() => {
      registry.publish({ id: "a1", name: "Lyra", status: "running", runnerLabel: "Claude Code" });
      registry.publish({ id: "a2", name: "Ivo", status: "idle" });
      registry.publish({ id: "a3", name: "Nia", status: "needs-you" });
    });
    const groups = screen.getAllByRole("region").map((group) => group.getAttribute("aria-label"));
    expect(groups.filter((label) => ["Needs you", "Working", "Idle"].includes(label ?? ""))).toEqual(["Needs you", "Working", "Idle"]);
    expect(within(screen.getByRole("region", { name: "Needs you" })).getByText("Nia — run migrate")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Working" })).getByText(/Claude Code/)).toBeInTheDocument();
    expect(screen.getByText("1 working · 1 wait")).toBeInTheDocument();
  });

  it("a row press flies to its node; hover actions focus and close it", async () => {
    const { props } = view([node("t1", "terminal", { label: "Build" })]);
    await userEvent.click(screen.getAllByRole("button", { name: /Build/ })[0]);
    expect(props.onFocusNode).toHaveBeenCalledWith("t1", expect.anything());
    await userEvent.click(screen.getByRole("button", { name: /^Close / }));
    expect(props.onCloseNode).toHaveBeenCalledWith("t1");
  });

  it("renames a terminal inline, and refuses an empty name", async () => {
    const onRenameNode = vi.fn();
    view([node("t1", "terminal", { label: "Build" })], { onRenameNode });
    await userEvent.click(screen.getByRole("button", { name: /^Rename / }));
    const input = screen.getByRole("textbox", { name: "Terminal name" });
    await userEvent.clear(input);
    await userEvent.type(input, "{Enter}");
    expect(onRenameNode).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-invalid", "true");
    await userEvent.type(input, "Deploy{Enter}");
    expect(onRenameNode).toHaveBeenCalledWith("t1", "Deploy");
  });

  it("offers New terminal in the app bar and on the empty board", async () => {
    const onAddTerminal = vi.fn();
    view([], { onAddTerminal });
    expect(screen.getByText("Nothing on this canvas yet.")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "New terminal" });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]);
    expect(onAddTerminal).toHaveBeenCalled();
  });

  it("an ask from another app opens where it is answered", async () => {
    const onOpen = vi.fn();
    view([], { needsYou: [{ id: "factory:r1", paneId: "", source: "factory", name: "TKT-123 run", waitingMs: 5_000, onOpen }] });
    await userEvent.click(screen.getByRole("button", { name: /TKT-123 run/ }));
    expect(onOpen).toHaveBeenCalled();
  });
});
