import { describe, expect, it } from "vitest";
import type { SizedPage } from "@/modules/browser/domain/page-sizes";
import { fixAsk } from "../board-compare";
import { fixCount, saysOf, sizeLines, sizeOfDesign, sizeProblems, sizeRows, sizesToCheck, worstRow, type SizeLook } from "../board-compare-sizes";

const page = (more: Partial<SizedPage>): SizedPage => ({ url: "http://localhost:5173/login", width: 820, height: 1180, paper: "", misfits: [], places: [], ...more });
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const look = (mode: SizeLook["mode"], it: SizedPage | null): SizeLook => ({ mode, page: it, pictures: [], problems: it ? sizeProblems(it) : [] });
const tablet = page({ misfits: [{ kind: "wide", tag: "footer", name: "footer", selector: "footer.`links\nnow", over: 96, boxes: [box(28, 588, 888, 30)] }] });
const desktop = page({ width: 1440, stretched: [{ tag: "input", selector: "#email, #password", width: 1384, boxes: [box(28, 140, 1384, 44), box(28, 228, 1384, 44)] }] });

describe("the sizes without a design", () => {
  it("are those the design does not stand for", () => {
    expect([340, 768, 1280].map(sizeOfDesign)).toEqual(["mobile", "tablet", "desktop"]);
    expect(sizesToCheck(1280)).toEqual(["mobile", "tablet"]);
  });

  it("say what does not fit, marked up to the edge of the page", () => {
    expect(sizeProblems(tablet)).toMatchObject([{ what: "Footer", says: "is 96 px too wide", places: [[28, 588, 792, 30]], where: "footer. links now" }]);
    expect(sizeProblems(desktop)).toMatchObject([{ what: "Input", says: "is 1384 px wide", times: 2, guess: true }]);
  });

  it("send what was measured, and a guess only when the user adds it", () => {
    const sizes = [look("tablet", tablet), look("desktop", desktop)];
    const rows = sizeRows({ differences: [], sizes }, { w: 340, h: 520 });
    expect(rows.map((row) => [row.name, row.w, row.design, row.problems.length])).toEqual([["Phone", 340, true, 0], ["Tablet", 820, false, 1], ["Desktop", 1440, false, 1]]);
    // The numbers count on over the sizes: "2" is one thing only.
    expect(rows.map((row) => row.from)).toEqual([1, 1, 2]);
    expect(rows.map(saysOf)).toEqual(["Same as the design", "1 problem", "1 guess"]);
    expect([worstRow(rows)?.mode, fixCount(rows)]).toEqual(["tablet", 1]);
    expect(sizeLines(rows)).toEqual(["- at 820 x 1180 px: Footer is 96 px too wide (`footer. links now`)"]);
    sizes[1].problems[0].asked = true;
    expect(sizeLines(rows)[1]).toBe("- at 1440 x 900 px: Input (2 places) is 1384 px wide, too wide for what it is (`#email, #password`)");
    const ask = fixAsk({ title: "Login form", w: 340, h: 520 }, "/tmp/a.html", tablet.url, [], sizeLines(rows));
    expect(ask).toContain("compared it with its design: /tmp/a.html\nThey match.\n\nThe design shows that size only.");
    expect(ask).toContain("keep it as designed at 340 px");
  });
});
