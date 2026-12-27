import type { Node } from "@xyflow/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Difference } from "../../../services/board-agent/board-compare";
import type { Compared } from "../../../services/board-agent/board-compare-store";
import type { BoardJobView } from "../../../services/board-agent/board-job-watch";
import { BoardJobCard } from "../BoardJobCard";

const link = vi.hoisted(() => ({ openLink: vi.fn(async () => {}) }));
vi.mock("@/lib/link-router", () => link);

const job: BoardJobView = { id: "j", title: "Login form", w: 340, h: 520, agentId: "kai", agentName: "Kai", ask: "", at: 1, doneAt: 2, pageId: "p", view: { phase: "done", name: "Kai", step: null } };
const node: Node = { id: "p", position: { x: 0, y: 0 }, data: {} };
const url = "http://localhost:5173/login";
const difference: Difference = { what: "Button height", says: "is 49, should be 52", is: "49", should: "52", at: [28, 302, 284, 52], places: [[28, 302, 284, 49]], times: 1 };
const done = (differences: Difference[]) => ({ state: "done", url, of: "", differences }) as unknown as Compared;

function show(result: Compared | undefined, more: Partial<BoardJobView> = {}, on: Node | null = node) {
  const spies = { onGo: vi.fn(), onCompare: vi.fn(), onFix: vi.fn(), onShow: vi.fn() };
  render(<BoardJobCard job={{ ...job, ...more }} compare={{ node: on, result }} picked={null} {...spies} />);
  return spies;
}

describe("BoardJobCard", () => {
  it("asks for the address when the agent did not say it, and takes a short one", () => {
    const { onCompare } = show(undefined);
    const field = screen.getByRole("textbox", { name: "Address of the page" });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Compare" }).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "localhost:5173/login" } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(onCompare).toHaveBeenCalledWith(url);
  });

  it("lists what is not the same, shows it and has it fixed", () => {
    const { onFix, onShow } = show(done([difference]));
    expect(screen.getByRole("status").textContent).toBe("1 difference/login");
    fireEvent.click(screen.getByTitle("Button height is 49, should be 52"));
    expect(onShow).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }));
    expect(onFix).toHaveBeenCalledOnce();
  });

  it("compares again, and shows the rest of a long list", () => {
    const { onCompare, onShow } = show(done(Array.from({ length: 8 }, (_, i) => ({ ...difference, what: `Label ${i}` }))));
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    fireEvent.click(screen.getByTitle(/^Label 7/));
    expect(onShow).toHaveBeenCalledWith(7);
    fireEvent.click(screen.getByRole("button", { name: "Compare again" }));
    expect(onCompare).toHaveBeenCalledWith(url);
  });

  it("says when it matches, and opens the page", () => {
    show(done([]));
    expect(screen.getByRole("status").textContent).toBe("Matches the design/login");
    // One size, one state: the card must not promise more.
    expect(screen.getByText(/Other sizes, hover and error messages are not checked/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the page" }));
    expect(link.openLink).toHaveBeenCalledWith(url, expect.anything());
  });

  it("says when the app is not running, and offers no comparison without the design", () => {
    show({ state: "off", url }, { url });
    expect(screen.getByText(/Nothing answers at localhost:5173/)).toBeTruthy();
  });

  it("points to the agent's answer when the design is gone", () => {
    show(undefined, {}, null);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Go to Kai" })).toBeTruthy();
  });
});
