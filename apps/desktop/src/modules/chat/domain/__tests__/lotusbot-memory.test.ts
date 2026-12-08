import { describe, expect, it } from "vitest";
import { kb, nearlyFull, noteAge, noteTitle, textBytes, unusedStarters, withStarter } from "../lotusbot-memory";

describe("LotusBot Memory helpers (#386)", () => {
  it("reads sizes in KB with one decimal and counts UTF-8 bytes", () => {
    expect(kb(1740)).toBe("1.7 KB");
    expect(textBytes(" é ")).toBe(2);
  });

  it("calls Memory nearly full from 90 % of the cap", () => {
    expect(nearlyFull(7372, 8192)).toBe(false);
    expect(nearlyFull(7373, 8192)).toBe(true);
    expect(nearlyFull(1, 0)).toBe(false);
  });

  it("says how long ago a note changed in plain words", () => {
    const now = Date.UTC(2026, 11, 8);
    const ago = (days: number) => noteAge(now - days * 86_400_000, now);
    expect([ago(0), ago(1), ago(2), ago(7), ago(15), ago(31), ago(90)]).toEqual(["today", "1 day", "2 days", "1 week", "2 weeks", "1 month", "3 months"]);
  });

  it("names the index Index and a note by its file name", () => {
    expect(noteTitle({ name: "MEMORY", index: true })).toBe("Index");
    expect(noteTitle({ name: "acme-web", index: false })).toBe("acme-web");
  });

  it("adds a starter on its own line and hides it once used", () => {
    expect(withStarter("", "Role: ")).toBe("Role: ");
    expect(withStarter("Developer.\n", "Role: ")).toBe("Developer.\nRole: ");
    expect(unusedStarters("Role: developer").map((s) => s.label)).toEqual(["Working hours", "Language", "Answers"]);
  });
});

import { rememberedNotes } from "../lotusbot-memory";

describe("rememberedNotes (#386)", () => {
  it("names the notes a turn wrote in LotusBot's memory folder, never the index, each once", () => {
    const folder = "/state/lotusbot";
    expect(
      rememberedNotes(
        [
          "/state/lotusbot/memory/review-habits.md",
          "/state/lotusbot/memory/MEMORY.md",
          "/state/lotusbot/memory/review-habits.md",
          "memory/acme.md",
          "/state/lotusbot/notes.md",
          "/state/lotusbot/memory/deep/x.md",
          "/repo/memory/other.md",
        ],
        folder,
      ),
    ).toEqual(["review-habits", "acme"]);
  });
});

import { joinNote, splitNote } from "../lotusbot-memory";

describe("splitNote / joinNote (#386)", () => {
  const note = "---\nname: habits\ndescription: Reviews PRs before 10:00\nmetadata:\n  type: user\n---\n\nThe user reviews PRs before 10:00.\n\n**How:** oldest first.";

  it("hides the header from the editor and keeps it on save", () => {
    const parts = splitNote(note);
    expect(parts).toEqual({
      header: ["name: habits", "metadata:", "  type: user"],
      description: "Reviews PRs before 10:00",
      body: "The user reviews PRs before 10:00.\n\n**How:** oldest first.",
    });
    expect(joinNote(parts)).toBe(note);
    expect(joinNote({ ...parts, description: "Reviews PRs\nbefore 9:00" })).toContain("name: habits\ndescription: Reviews PRs before 9:00\nmetadata:");
  });

  it("leaves a plain note plain, and gives it a header only when a summary is added", () => {
    expect(splitNote("Plain text.")).toEqual({ header: null, description: "", body: "Plain text." });
    expect(joinNote({ header: null, description: "", body: "Plain text." })).toBe("Plain text.");
    expect(joinNote({ header: null, description: "Short", body: "Plain text." })).toBe("---\ndescription: Short\n---\n\nPlain text.");
  });
});
