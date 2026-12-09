import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const link = vi.hoisted(() => ({ openLink: vi.fn(async () => {}) }));
vi.mock("@/lib/link-router", () => link);

import { BRIEF } from "../../../domain/__tests__/morning-brief.fixture";
import { FileLinksContext } from "../../ChatFiles";
import { TurnActionsContext, type TurnActions } from "../../ChatTurnActions";
import { MorningBrief, OPEN_PANE_EVENT, OPEN_TASK_EVENT, captionCount } from "../MorningBrief";

function renderBrief(open = vi.fn()) {
  const browse = vi.fn();
  const actions = { open } as unknown as TurnActions;
  render(
    <FileLinksContext.Provider value={{ browse } as never}>
      <TurnActionsContext.Provider value={actions}>
        <MorningBrief brief={BRIEF} automation="Morning summary" />
      </TurnActionsContext.Provider>
    </FileLinksContext.Provider>,
  );
  return { browse, open };
}

describe("MorningBrief (#388, direction B)", () => {
  it("draws the day's cover, the lead, Start here and the rest", () => {
    renderBrief();
    expect(screen.getByRole("article", { name: "Morning summary: the Wednesday brief" })).toBeTruthy();
    expect(screen.getByText("09 DEC 2026")).toBeTruthy();
    expect(screen.getByText(BRIEF.lead)).toBeTruthy();
    expect(screen.getByText("acme/acme-web#412 · Fix login")).toBeTruthy();
    expect(screen.getByText("Open 2 days, dev-two is blocked on it.")).toBeTruthy();
    // The pick is not listed again; the rest are, numbered from ii.
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("ii")).toBeTruthy();
    expect(screen.getByText("in review")).toBeTruthy();
  });

  it("shows six rows at first and the rest on request", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...BRIEF.items[2], key: `task:k${i}`, title: `Task ${i}` }));
    render(<MorningBrief brief={{ ...BRIEF, start: null, items: many }} automation="Morning summary" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(9);
    expect(screen.getByRole("button", { name: "Show fewer" })).toBeTruthy();
  });

  it("says how many are new and how many still wait", () => {
    expect(captionCount(BRIEF)).toBe("2 new");
    expect(captionCount({ ...BRIEF, newCount: 0, againCount: 2 })).toBe("2 still waiting");
    expect(captionCount({ ...BRIEF, againCount: 1 })).toBe("2 new, 1 still waiting");
  });

  it("opens each item where it lives: a PR in Lotus Browser, a chat in Chat, a task in Tasks", () => {
    const { browse, open } = renderBrief();
    fireEvent.click(screen.getByRole("button", { name: "Open acme/acme-web#412" }));
    expect(link.openLink).toHaveBeenCalledWith("https://github.com/acme/acme-web/pull/412", expect.objectContaining({ here: browse }));

    fireEvent.click(screen.getByText(/Orbit · Ship the migration/));
    expect(open).toHaveBeenCalledWith("t1");

    const seen = vi.fn();
    window.addEventListener(OPEN_TASK_EVENT, (e) => seen((e as CustomEvent).detail));
    fireEvent.click(screen.getByText(/Task #390 · GitHub read tools/));
    expect(seen).toHaveBeenCalledWith({ taskId: "k1", workspaceId: "w1" });
  });

  it("opens a waiting terminal pane where it lives, in Code or on the canvas", () => {
    const pane = { key: "pane:p1@9", section: "waiting" as const, label: "Lyra", title: "Add the login page", detail: "waits for your answer, in acme-web",
      since_ms: null, open: { kind: "pane" as const, target: "p1", workspace: "codespace" }, new: true, again: false };
    render(<MorningBrief brief={{ ...BRIEF, items: [...BRIEF.items, pane] }} automation="Morning summary" />);
    const seen = vi.fn();
    window.addEventListener(OPEN_PANE_EVENT, (e) => seen((e as CustomEvent).detail));
    fireEvent.click(screen.getByText(/Lyra · Add the login page/));
    expect(seen).toHaveBeenCalledWith({ paneId: "p1", surface: "codespace" });
  });
});
