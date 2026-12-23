import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { changeKey, compareProof, pagePath, readProof, restless, seenChanges, undoAsk, type AskedNote, type PageNode, type PageRead } from "../page-proof";

const INDEX = { color: 0, fill: 1, size: 3, padTop: 11, padRight: 12, padBottom: 13, padLeft: 14 };
const styles: string[][] = [];
const look = (over: Partial<Record<keyof typeof INDEX, string>> = {}) => {
  const row = Array.from({ length: 25 }, () => "0px");
  row[INDEX.color] = "rgb(0, 0, 0)";
  row[INDEX.fill] = "rgba(0, 0, 0, 0)";
  row[INDEX.size] = "16px";
  for (const [key, value] of Object.entries(over)) row[INDEX[key as keyof typeof INDEX]] = value;
  return styles.push(row) - 1;
};
const plain = look();
const el = (t: string, x = "", c: PageNode[] = [], over: Partial<PageNode> = {}): PageNode => ({ t, n: t, x, s: plain, b: [0, 0, 100, 20], c, ...over });
const page = (...c: PageNode[]): PageRead => ({ url: "http://localhost:3000/pricing", width: 800, height: 1000, view: 600, zoom: 1, paper: "", styles, root: el("body", "", c) });
const note = (n: number, tag: string): AskedNote => ({ n, els: [{ selector: `#${tag}`, tag, name: tag }] });

describe("compareProof", () => {
  it("knows the change a note asked for from one nobody did, and a card that only moved", () => {
    const before = page(el("h1", "One price", [], { m: [1] }), el("a", "Start", [], { m: [0] }), el("div", "Solo"), el("footer", "Per month"));
    const pad = look({ padLeft: "26px", padRight: "26px", fill: "rgb(61, 90, 69)" });
    const after = page(
      el("h1", "One price", [], { s: look({ color: "rgb(61, 90, 69)" }), m: [1] }),
      el("a", "Start", [], { s: pad, m: [0] }),
      el("div", "Solo", [], { b: [0, 90, 100, 20] }),
      el("footer", "Per month", [], { s: look({ size: "19px" }), b: [5, 400, 60, 20] }),
    );
    expect(compareProof(before, after, [note(1, "a"), note(2, "h1")]).map(({ n, name, says }) => [n, name, says])).toEqual([
      [1, "Button", "Fill none → #3d5a45 · Padding X 0 → 26"],
      [2, "Heading", "Text #000000 → #3d5a45"],
      [null, "Footer", "Size 16 → 19"],
    ]);
    const undo = undoAsk(compareProof(before, after, [note(1, "a"), note(2, "h1")])[2], after.url);
    expect(undo).toContain("footer “Per month”: Size 16 → 19");
    expect(undo).toContain("/pricing");
  });

  it("says when a note's element looks the same", () => {
    const same = page(el("h1", "Hi", [], { m: [0] }));
    const [change] = compareProof(same, same, [note(1, "h1")]);
    expect(change).toMatchObject({ n: 1, says: "" });
    expect(seenChanges([change])).toEqual([]);
  });

  it("counts a look handed down once, and the same change on a row of cards once", () => {
    const red = look({ color: "rgb(255, 0, 0)" });
    const cards = (s: number) => [1, 2, 3].map((i) => el("article", `Plan ${i}`, [el("p", `Text ${i}`, [], { s })], { s }));
    const changes = compareProof(page(...cards(plain)), page(...cards(red)), []);
    expect(changes).toHaveLength(1);
    expect(changes[0].boxes).toHaveLength(3);
  });

  it("finds the rest again around something added, and gives an addition beside a note to that note", () => {
    const before = page(el("div", "", [el("h1", "Hi", [], { m: [0] })]), el("p", "One"), el("p", "Two"));
    const after = page(el("div", "", [el("h1", "Hi"), el("small", "Under it")]), el("p", "New"), el("p", "One"), el("p", "Two"));
    expect(compareProof(before, after, [note(1, "h1")]).map((c) => [c.n, c.says])).toEqual([[1, "Added “Under it”"], [null, "Added “New”"]]);
    const gone = compareProof(after, before, []);
    expect(gone.map((c) => [c.says, c.side])).toEqual([["Removed “Under it”", "before"], ["Removed “New”", "before"]]);
  });

  it("leaves out what moves by itself, what is under the pointer, and another window width", () => {
    const [a, b, c] = ["10:01", "10:02", "10:03"].map((time) => page(el("time", time), el("p", "x", [], time === "10:01" ? {} : { h: 1, s: look({ size: "20px" }) })));
    expect(compareProof(a, c, [], restless(b, c))).toEqual([]);
    expect(changeKey(a, c)).toContain("10:03");
    expect(compareProof(a, { ...c, width: 500 }, [])).toEqual([]);
  });
});

describe("readProof", () => {
  const pack = (json: unknown, ...pdfs: string[]) => {
    const text = new TextEncoder().encode(typeof json === "string" ? json : JSON.stringify(json));
    const parts = [text, ...pdfs.map((pdf) => new TextEncoder().encode(pdf))];
    const out = new Uint8Array(parts.reduce((sum, part) => sum + 4 + part.length, 0));
    let at = 0;
    for (const part of parts) {
      new DataView(out.buffer).setUint32(at, part.length, true);
      out.set(part, at + 4);
      at += 4 + part.length;
    }
    return out.buffer;
  };
  it("reads the page and its picture, and checks each field", () => {
    const read = readProof(pack({ url: "http://a/", width: "wide", height: 5, styles: [["red"], 3], root: { t: "body", b: [1, null], c: [{ t: 4 }, { t: "p", m: [0, "x"] }] } }, "%PDF", "%PDF-2"));
    expect(read?.pictures.map((blob) => blob.size)).toEqual([4, 6]);
    expect(read?.page).toMatchObject({ width: 1, height: 5, root: { b: [1, 0, 0, 0], c: [{ t: "p", m: [0] }] } });
    expect(readProof(pack("not json"))).toBeNull();
    expect(readProof(new ArrayBuffer(2))).toBeNull();
    expect(readProof(pack({ url: "u", styles: [] }))?.pictures).toEqual([]);
  });

  it("names a style for each one the page reads", () => {
    const script = readFileSync(join(process.cwd(), "scripts/browser/page-proof.js"), "utf8");
    const names = /const STYLES = (\[.*?\]);/.exec(script)![1];
    const read = readProof(pack({ url: "u", styles: [JSON.parse(names)] }))!;
    expect(read.page.styles[0]).toEqual(JSON.parse(names));
    expect(pagePath("file:///x/my%20page.html")).toBe("my page.html");
  });
});
