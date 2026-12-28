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
const guess: Difference = { what: "Button", says: "is stretched to 1384 px", at: [28, 302, 1384, 48], places: [[28, 302, 1384, 48]], times: 1, guess: true };
const sizes = (tablet: Difference[] = [], desktop: Difference[] = []) => [{ mode: "tablet", page: {}, pictures: [], problems: tablet }, { mode: "desktop", page: {}, pictures: [], problems: desktop }];
const quiet = { mode: "mobile", problems: [], designed: true, read: true, opens: false };
const done = (differences: Difference[], looks: unknown[] = sizes(), hover: unknown = quiet) => ({ hover, state: "done", url, of: "", differences, sizes: looks }) as unknown as Compared;

function show(result: Compared | undefined, more: Partial<BoardJobView> = {}, on: Node | null = node) {
  const spies = { onGo: vi.fn(), onCompare: vi.fn(), onFix: vi.fn(), onShow: vi.fn() };
  render(<BoardJobCard job={{ ...job, ...more }} compare={{ node: on, result }} shown={null} {...spies} />);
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
    expect(screen.getByRole("status").textContent).toBe("1 thing to fix/login");
    fireEvent.click(screen.getByTitle("Phone: Button height is 49, should be 52"));
    expect(onShow).toHaveBeenCalledWith("mobile", 0, "rest");
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }));
    expect(onFix).toHaveBeenCalledOnce();
  });

  it("shows the rest of a long list, and the page on the Board again", () => {
    const { onShow } = show(done(Array.from({ length: 8 }, (_, i) => ({ ...difference, what: `Label ${i}` }))));
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    fireEvent.click(screen.getByTitle(/^Phone: Label 7/));
    expect(onShow).toHaveBeenCalledWith("mobile", 7, "rest");
    fireEvent.click(screen.getByRole("button", { name: "Show it on the Board" }));
    expect(onShow).toHaveBeenCalledWith("mobile", null, "rest");
  });

  it("says when it matches, and opens the page", () => {
    show(done([]));
    expect(screen.getByRole("status").textContent).toBe("Good at every size/login");
    // One design, one state: the card must not promise more.
    expect(screen.getByText("Phone is the same as the design. Tablet and Desktop have no design, and everything fits. Hover is the same as the design too. Error messages are not checked.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the page" }));
    expect(link.openLink).toHaveBeenCalledWith(url, expect.anything());
  });

  it("numbers the problems over all sizes, and says when one could not be checked", () => {
    const wide = { ...difference, what: "Footer", says: "is 96 px too wide", is: undefined, should: undefined };
    const [tablet, desktop] = sizes([wide]);
    const { onShow } = show(done([difference], [tablet, { ...desktop, page: null }]));
    expect(screen.getByRole("status").textContent).toBe("2 things to fix/login");
    expect(screen.getByTitle(/^Tablet: Footer/).textContent).toBe("2Tablet · Footer96 px too wide");
    fireEvent.click(screen.getByTitle(/^Tablet: Footer/));
    expect(onShow).toHaveBeenCalledWith("tablet", 0, "rest");
    expect(screen.getByText(/^Desktop could not be checked\./)).toBeTruthy();
  });

  it("lists what the mouse does not change, and promises nothing it did not see", () => {
    const { onShow, onFix } = show(done([], sizes(), { ...quiet, problems: [{ ...difference, what: "Button colour" }], opens: true }));
    expect(screen.getByRole("status").textContent).toBe("1 thing to fix/login");
    expect(screen.getByText("What opens under the mouse is not checked. Error messages are not checked.")).toBeTruthy();
    fireEvent.click(screen.getByTitle(/^Hover: Button colour/));
    expect(onShow).toHaveBeenCalledWith("mobile", 0, "hover");
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }));
    expect(onFix).toHaveBeenCalledOnce();
    show(done([], sizes(), { ...quiet, designed: false }));
    expect(screen.getByText(/The design has no hover\. Error messages/)).toBeTruthy();
    show(done([], sizes(), null));
    expect(screen.getByText(/Hover could not be checked\. Error messages/)).toBeTruthy();
  });

  it("does not send a guess by itself", () => {
    show(done([], sizes([], [guess])));
    expect(screen.getByRole("status").textContent).toBe("Good at every size/login");
    expect(screen.getByTitle(/^Desktop: Button/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Fix/ })).toBeNull();
    show(done([], sizes([], [{ ...guess, asked: true }])));
    expect(screen.getByRole("button", { name: "Fix it" })).toBeTruthy();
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
