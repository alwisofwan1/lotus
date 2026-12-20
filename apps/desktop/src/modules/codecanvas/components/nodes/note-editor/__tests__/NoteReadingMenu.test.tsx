import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { NoteReadingMenu } from "../NoteReadingMenu";
import { getNoteReadingPrefs, noteReadingStyle, NOTE_READING_DEFAULTS, resetNoteReadingPrefsForTest } from "../note-reading-prefs";

beforeEach(() => {
  localStorage.clear();
  resetNoteReadingPrefsForTest();
});

describe("NoteReadingMenu", () => {
  it("opens from Aa and closes on Escape", () => {
    render(<NoteReadingMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Text settings" }));
    const panel = screen.getByRole("dialog", { name: "Text settings" });
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("saves the line height, font, width and size for every note", () => {
    render(<NoteReadingMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Text settings" }));
    fireEvent.click(screen.getByRole("radio", { name: "Relaxed" }));
    fireEvent.click(screen.getByRole("radio", { name: "Serif" }));
    fireEvent.click(screen.getByRole("radio", { name: "Wide" }));
    fireEvent.change(screen.getByRole("slider", { name: "Text size" }), { target: { value: "17" } });

    expect(getNoteReadingPrefs()).toEqual({ face: "serif", size: 17, lineHeight: "relaxed", width: "wide" });
    expect(screen.getByRole("radio", { name: "Relaxed" })).toHaveAttribute("aria-checked", "true");
    expect(JSON.parse(localStorage.getItem("lotus.canvas.note-reading")!)).toMatchObject({ lineHeight: "relaxed" });

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(getNoteReadingPrefs()).toEqual(NOTE_READING_DEFAULTS);
  });
});

describe("note reading prefs", () => {
  it("sets no CSS variable for a default, so the stylesheet decides", () => {
    expect(noteReadingStyle(NOTE_READING_DEFAULTS)).toEqual({});
    expect(noteReadingStyle({ ...NOTE_READING_DEFAULTS, lineHeight: "compact", size: 14 })).toEqual({ "--note-lh": "1.5", "--note-fs": "14px" });
  });

  it("falls back field by field on a stored value it does not know", () => {
    localStorage.setItem("lotus.canvas.note-reading", JSON.stringify({ face: "comic", size: 99, lineHeight: "relaxed" }));
    expect(getNoteReadingPrefs()).toEqual({ ...NOTE_READING_DEFAULTS, lineHeight: "relaxed" });
  });
});
