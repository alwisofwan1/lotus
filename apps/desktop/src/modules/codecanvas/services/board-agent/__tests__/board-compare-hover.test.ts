import { describe, expect, it } from "vitest";
import { fixAsk, sayDifference, type SeenPage, type SeenPart } from "../board-compare";
import { compareHover } from "../board-compare-hover";
import { fixCount, hoverLines, saysOf, sizeLines, sizeRows, worstRow } from "../board-compare-sizes";

const words = { size: 15, weight: "400", colour: "#75666d", font: "Inter", spacing: 0, line: "", slant: "" };
const paint = { fill: "#7a2d4a", image: "", radius: "12", border: 0, edge: "", shadow: "", opacity: 1 };
const page = (button: object, link: object, more: Partial<SeenPage> = {}, extra: SeenPart[] = []): SeenPage => ({
  url: "http://localhost:5173/login", width: 1440, height: 900, view: 900, paper: "#ffffff", busy: false,
  parts: [
    { k: "box", t: "button", x: "Sign in", b: [880, 522, 400, 48], l: { ...paint, ...button } },
    { k: "text", t: "button", x: "Sign in", b: [1050, 537, 60, 18], l: { ...words, colour: "#ffffff" } },
    { k: "text", t: "a", x: "Forgot your password?", b: [1000, 586, 160, 18], l: { ...words, ...link } },
    ...extra,
  ],
  ...more,
});
const design = { rest: page({}, {}), hover: page({ fill: "#5b1d35" }, { colour: "#7a2d4a", line: "underline" }) };
const says = (it: { problems: Parameters<typeof sayDifference>[0][] }) => it.problems.map(sayDifference);

describe("compareHover", () => {
  it("says what the page does not do under the mouse, and marks where", () => {
    const it = compareHover(design, { rest: page({}, {}), hover: page({}, { colour: "#7a2d4a" }) });
    expect(says(it)).toEqual(["Button colour is #7a2d4a, should be #5b1d35", "Link underline is none, should be underline"]);
    // One mouse for the button and its words.
    expect(it.spots).toEqual([[880, 522, 400, 48], [1000, 586, 160, 18]]);
    expect(compareHover(design, { rest: page({}, {}), hover: design.hover }).problems).toEqual([]);
  });

  it("does not say again what is wrong without a mouse", () => {
    const flat = { radius: "4" };
    const it = compareHover(design, { rest: page(flat, {}), hover: page({ ...flat, fill: "#5b1d35" }, { colour: "#7a2d4a", line: "underline" }) });
    expect(it.problems).toEqual([]);
  });

  it("says nothing about a part the design has no hover for, nor about what only the page has", () => {
    const wanted = { rest: page({}, {}), hover: page({ fill: "#5b1d35" }, {}) };
    const tip: SeenPart = { k: "text", t: "p", x: "Tip", b: [10, 10, 40, 18], l: words };
    expect(compareHover(wanted, { rest: page({}, {}), hover: page({ fill: "#5b1d35" }, { line: "underline" }, {}, [tip]) }).problems).toEqual([]);
    expect(compareHover({ rest: design.rest, hover: design.rest }, { rest: page({}, {}), hover: page({ fill: "#000000" }, {}) })).toMatchObject({ designed: false, problems: [] });
  });

  it("does not call a page wrong when its styles could not be read", () => {
    expect(compareHover(design, { rest: page({}, {}), hover: page({}, {}, { blind: true }) })).toMatchObject({ read: false, problems: [] });
  });

  it("counts on after the sizes, and goes to the agent in words of its own", () => {
    const hover = { mode: "mobile" as const, ...compareHover(design, { rest: page({}, {}), hover: page({}, { colour: "#7a2d4a", line: "underline" }) }) };
    const rows = sizeRows({ differences: [], sizes: [], hover }, { w: 340, h: 520 });
    expect(rows.map((row) => [row.state, row.from, saysOf(row)])).toEqual([["rest", 1, "Same as the design"], ["hover", 1, "1 difference"]]);
    expect([worstRow(rows)?.state, fixCount(rows), sizeLines(rows)]).toEqual(["hover", 1, []]);
    const ask = fixAsk({ title: "Login form", w: 340, h: 520 }, "/tmp/a.html", "http://localhost:5173/login", [], sizeLines(rows), [], hoverLines(rows));
    expect(ask).toContain("They match.\n\nWith the mouse on it this is not the same");
    expect(ask).toContain("\n- Button colour is #7a2d4a, should be #5b1d35\n\nMake the page match");
    expect(saysOf(sizeRows({ differences: [], sizes: [], hover: { ...hover, designed: false, problems: [] } }, { w: 340, h: 520 })[1])).toBe("No hover in the design");
  });
});
