import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { NeedsYouEntry } from "../../../../services/needs-you-queue";
import { DockInboxView } from "../DockInboxView";

const agent: NeedsYouEntry = { id: "node-1", paneId: "p1", name: "Lyra", waitingMs: 120_000, headline: "Run the migration?" };
const run = (onOpen: () => void): NeedsYouEntry => ({ id: "factory:r1", paneId: "", source: "factory", name: "TKT-123 run", waitingMs: 30_000, headline: "Plan waits for review", onOpen });

describe("DockInboxView", () => {
  it("shows one card per ask with its source, question and wait, and a status line", () => {
    render(<DockInboxView entries={[agent, run(vi.fn())]} onFocusAgent={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument();
    const card = screen.getByRole("article", { name: "Agent: Lyra" });
    expect(within(card).getByText("Run the migration?")).toBeInTheDocument();
    expect(within(card).getByText("2m")).toBeInTheDocument();
    expect(screen.getByText("2 waiting · newest 30s ago")).toBeInTheDocument();
    // No Done list exists, so no switch is offered.
    expect(screen.queryByRole("group", { name: /needs you/i })).toBeNull();
  });

  it("Open on an agent card flies to the agent; on another source it opens where it is answered", async () => {
    const onFocusAgent = vi.fn();
    const onOpen = vi.fn();
    render(<DockInboxView entries={[agent, run(onOpen)]} onFocusAgent={onFocusAgent} />);
    await userEvent.click(screen.getByRole("button", { name: /Open Lyra, Agent/ }));
    expect(onFocusAgent).toHaveBeenCalledWith("node-1");
    await userEvent.click(screen.getByRole("button", { name: /Open TKT-123 run, Factory/ }));
    expect(onOpen).toHaveBeenCalled();
  });

  it("narrows by source through the scope menu, and by text through the find row", async () => {
    render(<DockInboxView entries={[agent, run(vi.fn())]} onFocusAgent={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Everything/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Factory/ }));
    expect(screen.queryByRole("article", { name: "Agent: Lyra" })).toBeNull();
    expect(screen.getByRole("article", { name: "Factory: TKT-123 run" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Factory/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Everything/ }));
    await userEvent.type(screen.getByRole("searchbox"), "migration");
    expect(screen.getByRole("article", { name: "Agent: Lyra" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Factory: TKT-123 run" })).toBeNull();
  });

  it("says nothing needs you when the queue is empty", () => {
    render(<DockInboxView entries={[]} onFocusAgent={vi.fn()} />);
    expect(screen.getByText("Nothing needs you")).toBeInTheDocument();
    expect(screen.getByText("Nothing waiting")).toBeInTheDocument();
  });
});
