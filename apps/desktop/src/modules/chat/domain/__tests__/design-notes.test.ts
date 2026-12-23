import { describe, expect, it } from "vitest";

import { isBareNote, noteLines, notePick, pageNoteOf, readDesign, shotCrop } from "../design-notes";
import { splitPicks, withPicks } from "../preview";

const el = (selector: string) => ({ selector, tag: "button", name: "Button", text: "Save", component: "Button", styles: { padding: "8px" }, html: "<button>", box: { x: 1, y: 2, width: 3, height: 4 } });
const note = (over: object = {}) => ({ id: "n1", url: "http://localhost:3000/a", text: "Make it\nstand out", changes: {}, words: null, els: [el("#save"), el("#more")], ...over });
const report = (notes: unknown[], over: object = {}) => readDesign({ action: "design", rev: 3, picking: true, open: null, notes, ...over });
const pick = (over: object = {}) => notePick(report([note(over)])!.notes[0], { slot: "s", owner: "o" });

describe("design notes", () => {
  it("takes only what a card can say from the page", () => {
    expect(readDesign("x")).toBeNull();
    expect(readDesign({ action: "design" })).toBeNull();
    const { notes } = report([
      note({
        changes: {
          paddingX: { from: 14, to: 22 },
          radius: { from: 4, to: "9px; }" },
          fill: { from: null, to: "#ff0000", name: "--brand", css: "url(http://evil.example)" },
          ink: { from: "#000000", to: "#112233", name: "--ink", css: "var(--ink)" },
          position: { from: 0, to: 1 },
        },
      }),
      note({ id: "bad id" }),
      note({ id: "n2", els: [] }),
    ])!;
    expect(notes).toHaveLength(1);
    expect(notes[0].changes).toEqual({
      paddingX: { from: 14, to: 22 },
      fill: { from: null, to: "#ff0000" },
      ink: { from: "#000000", to: "#112233", name: "--ink", css: "var(--ink)" },
    });
  });

  it("cuts the picture to what is on screen", () => {
    const view = { id: "n", viewportWidth: 800, viewportHeight: 600 };
    expect(shotCrop({ ...view, x: -10, y: 580, width: 100, height: 40 })).toEqual({ x: 0, y: 580, width: 90, height: 20, viewportWidth: 800, viewportHeight: 600 });
    expect(shotCrop({ ...view, x: 0, y: 700, width: 100, height: 40 })).toBeNull();
  });

  it("goes back to the page as it came, and keeps Lotus's own picture", () => {
    const held = { ...pick(), images: [{ name: "a.png", content: "data:" }] };
    const next = notePick(pageNoteOf(held)[0], { slot: "s", owner: "other" }, held);
    expect(next.images).toEqual(held.images);
    expect(next.note?.owner).toBe("other");
    expect(pageNoteOf(next)[0]).toEqual(note());
  });

  it("reads as two lines, and is bare until something is asked", () => {
    expect(noteLines(pick())).toEqual({ top: "Make it\nstand out", low: "Button + 1 more" });
    const change = pick({ text: "", els: [el("#save")], changes: { paddingX: { from: 14, to: 22 } } });
    expect(noteLines(change)).toEqual({ top: "Padding X 14 → 22", low: "Button" });
    expect(isBareNote(change)).toBe(false);
    expect(isBareNote(pick({ text: " " }))).toBe(true);
  });

  it("goes in the message with its number and changes, and is read back as one line", () => {
    const sent = withPicks("Please", [
      pick(),
      pick({ id: "n2", text: 'Use "brand".', changes: { fill: { from: "#ffffff", to: "#aabbcc", name: "--brand", css: "var(--brand)" } }, words: { from: "Save", to: "Keep" } }),
    ]);
    expect(sent).toContain('n="1" note="Make it stand out" also="#more"');
    expect(sent).toContain('changes="Fill (background-color): #ffffff → #aabbcc = var(--brand)" words="Keep" was="Save"');
    const back = splitPicks(sent);
    expect(back.text).toBe("Please");
    expect(back.picks.map((p) => p.note)).toEqual([
      { n: "1", says: "Make it stand out" },
      { n: "2", says: 'Use "brand". Fill #ffffff → --brand · Text → “Keep”' },
    ]);
  });
});
