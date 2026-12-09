import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  getBriefFeedback: vi.fn(),
  setBriefVote: vi.fn(),
  setBriefKept: vi.fn(),
  setBriefFocus: vi.fn(),
}));
vi.mock("../../../runtime/chat-runtime-client", () => client);
vi.mock("@/lib/link-router", () => ({ openLink: vi.fn(async () => {}) }));

import { BRIEF } from "../../../domain/__tests__/morning-brief.fixture";
import { MorningBrief } from "../MorningBrief";

const empty = { votes: {}, kept: [] as string[], focus: "" };
const row = BRIEF.items.find((i) => i.key !== BRIEF.start?.key)!;

async function show(at = BRIEF.at) {
  render(<MorningBrief brief={{ ...BRIEF, at }} automation="Morning summary" />);
  await act(async () => {});
}

describe("Brief feedback (#402)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BRIEF.at + 60_000);
    client.getBriefFeedback.mockResolvedValue(empty);
    client.setBriefVote.mockImplementation(async (key: string, vote: string | null) => ({ ...empty, votes: vote ? { [key]: vote } : {} }));
    client.setBriefKept.mockImplementation(async (key: string, kept: boolean) => ({ ...empty, kept: kept ? [key] : [] }));
    client.setBriefFocus.mockImplementation(async (text: string) => ({ ...empty, focus: text.trim() }));
  });
  afterEach(() => vi.useRealTimers());

  it("a thumb down hides the row from briefs for 7 days and a second click takes it back", async () => {
    await show();
    const down = screen.getByRole("button", { name: `Hide ${row.label} from briefs for 7 days` });
    await act(async () => fireEvent.click(down));
    expect(client.setBriefVote).toHaveBeenLastCalledWith(row.key, "down");
    expect(down.closest("li")!.getAttribute("data-vote")).toBe("down");
    await act(async () => fireEvent.click(down));
    expect(client.setBriefVote).toHaveBeenLastCalledWith(row.key, null);
  });

  it("keeps a row in view, and its tag says so", async () => {
    await show();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: `Keep ${row.label} in view` })));
    expect(client.setBriefKept).toHaveBeenCalledWith(row.key, true);
    expect(screen.getByText("kept")).toBeTruthy();
  });

  it("saves the focus line, and Undo puts the old one back", async () => {
    client.getBriefFeedback.mockResolvedValue({ ...empty, focus: "old focus" });
    await show();
    const input = screen.getByLabelText("Tomorrow, focus on") as HTMLInputElement;
    expect(input.value).toBe("old focus");
    fireEvent.change(input, { target: { value: "agents waiting for me" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(client.setBriefFocus).toHaveBeenCalledWith("agents waiting for me");
    expect(screen.getByRole("status").textContent).toContain("The next brief starts from it.");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
    expect(client.setBriefFocus).toHaveBeenLastCalledWith("old focus");
  });

  it("a brief from an earlier day has no focus line, and rows not kept step back", async () => {
    client.getBriefFeedback.mockResolvedValue({ ...empty, kept: [row.key] });
    await show(BRIEF.at - 2 * 86_400_000);
    expect(screen.queryByLabelText("Tomorrow, focus on")).toBeNull();
    const rows = screen.getAllByRole("listitem");
    expect(rows.find((li) => li.hasAttribute("data-kept"))!.hasAttribute("data-stale")).toBe(false);
    expect(rows.some((li) => li.hasAttribute("data-stale"))).toBe(true);
  });
});
