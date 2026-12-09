import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/modules/lotus-settings/lotus-settings-context", () => ({
  useLotusSettings: () => ({ open: false, openSettings: settings.open, closeSettings: () => {} }),
}));
const client = vi.hoisted(() => ({
  getLotusBotMemory: vi.fn(),
  saveLotusBotNote: vi.fn(),
  deleteLotusBotNote: vi.fn(),
}));
vi.mock("../../runtime/chat-runtime-client", () => ({
  getLotusBotSoul: vi.fn(),
  onChatRailChange: () => () => {},
  getOffRecord: vi.fn(),
  setOffRecord: vi.fn(),
  ...client,
}));

import { LotusBotFolderContext, RememberedChips } from "../LotusBotMark";

const paths = ["/state/lotusbot/memory/review-habits.md", "/state/lotusbot/memory/MEMORY.md"];
const NOTE = "---\nname: review-habits\ndescription: how the user reviews\n---\n\nReviews before lunch.";
const INDEX = "- review-habits.md — how the user reviews";
const note = (name: string, text: string) => ({ name, index: name === "MEMORY", summary: "", text, bytes: text.length, modifiedMs: 0 });
const memory = (notes = [note("MEMORY", INDEX), note("review-habits", NOTE)]) => ({ notes, used: 0, cap: 8192 });

function show() {
  render(
    <LotusBotFolderContext.Provider value="/state/lotusbot">
      <RememberedChips paths={paths} />
    </LotusBotFolderContext.Provider>,
  );
  return screen.getByRole("button", { name: /Remembered · review-habits/ });
}

describe("RememberedChips (#386, #402)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.getLotusBotMemory.mockResolvedValue(memory());
    client.deleteLotusBotNote.mockResolvedValue(memory([note("MEMORY", "")]));
    client.saveLotusBotNote.mockImplementation(async (name: string, text: string) => memory([note("MEMORY", INDEX), note(name, text)]));
  });

  it("shows one chip per note, and a click shows the note's text, not its header", async () => {
    fireEvent.click(show());
    expect(await screen.findByText("Reviews before lunch.")).toBeInTheDocument();
    expect(screen.queryByText(/description:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All memory ↗" }));
    expect(settings.open).toHaveBeenCalledWith({ section: "lotusbot" });
  });

  it("Edit saves the new text and keeps the note's header", async () => {
    fireEvent.click(show());
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note text" }), { target: { value: "Reviews after lunch." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(client.saveLotusBotNote).toHaveBeenCalledWith(
        "review-habits",
        "---\nname: review-habits\ndescription: how the user reviews\n---\n\nReviews after lunch.",
      ),
    );
    expect(await screen.findByText("Reviews after lunch.")).toBeInTheDocument();
  });

  it("Forget deletes the note; Undo puts back the index and the note", async () => {
    const chip = show();
    fireEvent.click(chip);
    fireEvent.click(await screen.findByRole("button", { name: "Forget" }));
    await waitFor(() => expect(client.deleteLotusBotNote).toHaveBeenCalledWith("review-habits"));
    expect(await screen.findByRole("button", { name: /Forgotten · review-habits/ })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
    expect(client.saveLotusBotNote).toHaveBeenNthCalledWith(1, "MEMORY", INDEX);
    expect(client.saveLotusBotNote).toHaveBeenNthCalledWith(2, "review-habits", NOTE);
    expect(screen.getByRole("button", { name: /Remembered · review-habits/ })).toBeEnabled();
  });

  it("says so when the note is gone", async () => {
    client.getLotusBotMemory.mockResolvedValue(memory([note("MEMORY", "")]));
    fireEvent.click(show());
    expect(await screen.findByText("This note is no longer in Memory.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forget" })).toBeNull();
  });

  it("shows nothing in any other chat", () => {
    const { container } = render(<RememberedChips paths={paths} />);
    expect(container).toBeEmptyDOMElement();
  });
});
