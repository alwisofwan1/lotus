import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LotusBotMemory, MemoryNote } from "@/modules/chat/domain/lotusbot-memory";

const api = vi.hoisted(() => ({
  memory: { notes: [], used: 0, cap: 8192 } as LotusBotMemory,
  profile: "",
  saveNote: vi.fn(),
  deleteNote: vi.fn(),
  saveProfile: vi.fn(),
}));

vi.mock("@/modules/chat/runtime/chat-runtime-client", () => ({
  getLotusBotMemory: vi.fn(async () => structuredClone(api.memory)),
  saveLotusBotNote: (name: string, text: string) => api.saveNote(name, text),
  deleteLotusBotNote: (name: string) => api.deleteNote(name),
  getLotusBotProfile: vi.fn(async () => ({ text: api.profile, bytes: api.profile.length, cap: 4096 })),
  saveLotusBotProfile: (text: string) => api.saveProfile(text),
  onChatRailChange: () => () => {},
}));

import { LotusBotMemorySection, UNDO_MS } from "../sections/LotusBotMemorySection";
import { LotusBotProfileSection } from "../sections/LotusBotProfileSection";

const note = (name: string, text: string, extra: Partial<MemoryNote> = {}): MemoryNote => ({
  name,
  index: name === "MEMORY",
  summary: text.split("\n")[0],
  text,
  bytes: text.length,
  modifiedMs: Date.now(),
  ...extra,
});

beforeEach(() => {
  api.memory = {
    notes: [note("MEMORY", "- acme.md — sandbox off\n- release.md — Thursdays"), note("acme", "Tests need the sandbox off."), note("release", "Orbit ships on Thursdays.")],
    used: 120,
    cap: 8192,
  };
  api.profile = "";
  api.saveNote.mockReset().mockImplementation(async (name: string, text: string) => {
    api.memory.notes = api.memory.notes.map((n) => (n.name === name ? note(name, text) : n));
    return structuredClone(api.memory);
  });
  api.deleteNote.mockReset().mockImplementation(async (name: string) => {
    api.memory.notes = api.memory.notes.filter((n) => n.name !== name);
    return structuredClone(api.memory);
  });
  api.saveProfile.mockReset().mockImplementation(async (text: string) => {
    api.profile = text.trim();
    return { text: api.profile, bytes: api.profile.length, cap: 4096 };
  });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Settings › LotusBot › Memory (#386)", () => {
  it("lists the index first, marked Always read, then the notes, with how full Memory is", async () => {
    const { container } = render(<LotusBotMemorySection capKb={8} />);
    await screen.findByText("Index");
    const labels = [...container.querySelectorAll(".ui-row-label")].map((l) => l.textContent);
    expect(labels).toEqual(["IndexAlways read", "acme", "release"]);
    expect(screen.getByRole("img", { name: "Memory: 0.1 KB of 8.0 KB" })).toBeInTheDocument();
    expect(screen.getByText("0.1 KB of 8.0 KB")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Index" })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("keeps Edit and Delete clickable while they are faded out", async () => {
    render(<LotusBotMemorySection capKb={8} />);
    const del = await screen.findByRole("button", { name: "Delete acme" });
    // The reveal only fades: no pointer-events switch, so the cursor never loses the button.
    expect(del).toHaveClass("ui-row-reveal");
    expect(getComputedStyle(del).pointerEvents).not.toBe("none");
  });

  it("edits the summary and the text of a note with a header, and keeps the rest of the header", async () => {
    api.memory.notes.push(note("habits", "---\nname: habits\ndescription: Reviews PRs before 10:00\nmetadata:\n  type: user\n---\n\nOldest first."));
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit habits" }));
    expect(screen.getByRole("textbox", { name: "habits text" })).toHaveValue("Oldest first.");
    fireEvent.change(screen.getByRole("textbox", { name: "habits summary" }), { target: { value: "Reviews PRs before 9:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.saveNote).toHaveBeenCalledWith("habits", "---\nname: habits\ndescription: Reviews PRs before 9:00\nmetadata:\n  type: user\n---\n\nOldest first.");
  });

  it("edits a note in place and saves it", async () => {
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit acme" }));
    const field = screen.getByRole("textbox", { name: "acme text" });
    fireEvent.change(field, { target: { value: "Tests need the sandbox off.\nStaging deploys from main." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.saveNote).toHaveBeenCalledWith("acme", "Tests need the sandbox off.\nStaging deploys from main.");
    expect(screen.queryByRole("textbox", { name: "acme text" })).toBeNull();
  });

  it("cancels an edit with Escape and saves with ⌘↵", async () => {
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit acme" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "acme text" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "acme text" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit release" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "release text" }), { key: "Enter", metaKey: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.saveNote).toHaveBeenCalledWith("release", "Orbit ships on Thursdays.");
  });

  it("hides a deleted note at once, takes it back on Undo, and deletes it only after the undo window", async () => {
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete acme" }));
    expect(screen.queryByText("acme")).toBeNull();
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(screen.getByText("acme")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect(api.deleteNote).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete acme" }));
    expect(screen.getByRole("status")).toHaveTextContent("Forgot “acme”");
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect(api.deleteNote).toHaveBeenCalledWith("acme");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the index without a deleted note's line once the delete lands, unless the user already typed", async () => {
    api.deleteNote.mockImplementation(async (name: string) => {
      api.memory.notes = api.memory.notes
        .filter((n) => n.name !== name)
        .map((n) => (n.index ? note("MEMORY", "- release.md — Thursdays") : n));
      return structuredClone(api.memory);
    });
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete acme" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Index" }));
    expect(screen.getByRole("textbox", { name: "Index text" })).toHaveValue("- acme.md — sandbox off\n- release.md — Thursdays");
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect(screen.getByRole("textbox", { name: "Index text" })).toHaveValue("- release.md — Thursdays");
  });

  it("keeps what the user typed when the note changes on disk", async () => {
    render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete acme" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Index" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Index text" }), { target: { value: "mine" } });
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 10));
    expect(screen.getByRole("textbox", { name: "Index text" })).toHaveValue("mine");
  });

  it("still deletes a note when Settings closes inside the undo window", async () => {
    const { unmount } = render(<LotusBotMemorySection capKb={8} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete release" }));
    unmount();
    expect(api.deleteNote).toHaveBeenCalledWith("release");
  });

  it("warns on the index row when the index passes the 2 KB LotusBot reads", async () => {
    api.memory.notes[0] = note("MEMORY", "x".repeat(2100));
    render(<LotusBotMemorySection capKb={8} />);
    expect(await screen.findByText("Over 2 KB")).toBeInTheDocument();
    expect(screen.getByText(/reads only the first 2 KB/)).toBeInTheDocument();
  });

  it("explains what happens when Memory is nearly full", async () => {
    api.memory.used = 7600;
    render(<LotusBotMemorySection capKb={8} />);
    expect(await screen.findByRole("note")).toHaveTextContent(/Almost full.*shortens older notes/);
  });

  it("shows an example to start from when nothing is remembered", async () => {
    api.memory = { notes: [], used: 0, cap: 8192 };
    render(<LotusBotMemorySection capKb={8} />);
    expect(await screen.findByText("Nothing remembered yet")).toBeInTheDocument();
    expect(screen.getByText(/Remember that I review PRs/)).toBeInTheDocument();
  });
});

describe("Settings › LotusBot › About you (#386)", () => {
  it("saves the profile when the field is left, and a starter adds its line and goes away", async () => {
    render(<LotusBotProfileSection />);
    const field = await screen.findByRole("textbox", { name: "About you" });
    fireEvent.click(screen.getByRole("button", { name: "＋ Role" }));
    expect(field).toHaveValue("Role: ");
    expect(screen.queryByRole("button", { name: "＋ Role" })).toBeNull();
    fireEvent.change(field, { target: { value: "Role: developer on Orbit" } });
    fireEvent.blur(field);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.saveProfile).toHaveBeenCalledWith("Role: developer on Orbit");
    expect(screen.getByText("0.0 KB / 4 KB")).toBeInTheDocument();
    expect(field).toHaveClass("ui-field");
  });

  it("warns when the profile passes 4 KB", async () => {
    render(<LotusBotProfileSection />);
    const field = await screen.findByRole("textbox", { name: "About you" });
    fireEvent.change(field, { target: { value: "x".repeat(4200) } });
    expect(screen.getByText(/Over 4 KB/)).toBeInTheDocument();
  });
});
