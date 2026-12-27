import type { Node } from "@xyflow/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SizeStage } from "../../../hooks/useSizeDesign";
import type { BoardJob } from "../../../services/board-agent/board-build";
import { RISK_WORDS } from "../../../services/board-agent/board-git";
import { BoardSizeCard } from "../BoardSizeCard";

const job: BoardJob = { id: "j", title: "Login form", w: 340, h: 520, agentId: "kai", agentName: "Kai", ask: "", at: 1, doneAt: 2, pageId: "p" };
const node: Node = { id: "t", position: { x: 0, y: 0 }, width: 820, height: 1180, data: {} };
type Turn = Parameters<typeof BoardSizeCard>[0]["turn"];
const turn: Turn = { id: "1", requestId: "r", who: "claude", ask: "Design it for tablet", files: [], reading: null, say: "", drawing: null, phase: "done", error: null, startedAt: 1, status: null, ids: [], version: null, current: false, canUndo: false, canReturn: false, size: { job, mode: "tablet" } };
const drawing = { title: "", w: 820, h: 1180, count: null, replace: null, add: false, shapes: [] };

function show(stage: SizeStage, more: Partial<Turn> = {}, blocked: string | null = null, risk: Parameters<typeof BoardSizeCard>[0]["risk"] = null) {
  const spies = { onAdd: vi.fn(), onDiscard: vi.fn(), onReturn: vi.fn() };
  render(<BoardSizeCard turn={{ ...turn, ...more }} stage={stage} blocked={blocked} risk={risk} onShow={null} {...spies} />);
  return spies;
}
const title = () => screen.getByRole("status").textContent;

describe("BoardSizeCard", () => {
  it("offers a finished design, and says the first one stays", () => {
    const { onAdd, onDiscard } = show({ state: "ready", html: "", node }, { say: "Two columns now." });
    expect(title()).toBe("Tablet design is ready820 × 1180");
    expect(screen.getByText("Two columns now. The phone design does not change.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to project" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect([onAdd.mock.calls.length, onDiscard.mock.calls.length]).toEqual([1, 1]);
  });

  it("cannot be added while the agent is away, and says why", () => {
    show({ state: "ready", html: "", node }, {}, "Kai is still working");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add to project" }).disabled).toBe(true);
    expect(screen.getByTitle("Kai is still working")).toBeTruthy();
  });

  it("warns when the project has changes that are not committed", () => {
    show({ state: "ready", html: "", node }, {}, null, "changes");
    expect(screen.getByRole("alert").textContent).toBe(RISK_WORDS.changes);
  });

  it("brings back a discarded design", () => {
    const { onReturn } = show({ state: "none" }, { drawing, status: "undone", canReturn: true });
    expect(title()).toBe("Tablet designDiscarded");
    fireEvent.click(screen.getByRole("button", { name: "Bring back" }));
    expect(onReturn).toHaveBeenCalledWith("1");
  });

  it("says when no page came", () => {
    show({ state: "none" }, { say: "Which page do you mean?" });
    expect(title()).toBe("No Tablet design");
    expect(screen.getByText("Which page do you mean?")).toBeTruthy();
  });
});
