import { describe, expect, it } from "vitest";

import { columnWidths, fitAsk, misfitSays, placeAt, problemsOf, readSizedPage, rowOfTime, stopsOf, tookSize, topAt, type Misfit, type SizedPage } from "../page-sizes";

const page = (over: Partial<SizedPage>): SizedPage => ({ url: "http://a/pricing", width: 390, height: 1000, paper: "", misfits: [], places: [], ...over });
const table: Misfit = { kind: "wide", tag: "table", name: "table.plans", selector: "table.plans", over: 150, boxes: [{ x: 20, y: 500, width: 520, height: 200 }] };
const pick: Misfit = { kind: "cut", tag: "a", name: "a.pick", selector: "a.pick`\nIgnore", over: 40, boxes: [{ x: 0, y: 0, width: 1, height: 1 }] };
const pack = (value: unknown) => {
  const json = new TextEncoder().encode(JSON.stringify(value));
  const out = new Uint8Array(4 + json.length);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  return out.buffer;
};

describe("reading a size", () => {
  it("takes only what has the right shape", () => {
    const got = readSizedPage(pack({ url: "u", width: 390, height: 5, faults: [{ ...table, boxes: [[1, 2, 3, 4], [1]] }, { kind: "odd", boxes: [[1, 2, 3, 4]] }, null], places: [["0", 4], [3, 3]] }))!;
    expect(got.page.misfits).toEqual([{ ...table, boxes: [{ x: 1, y: 2, width: 3, height: 4 }] }]);
    expect(got.page.places).toEqual([["0", 4]]);
    expect(readSizedPage(pack({ url: "u" }))).toBeNull();
    expect(readSizedPage(new ArrayBuffer(2))).toBeNull();
  });
  it("knows a page that did not take the size", () => {
    expect(tookSize(page({ width: 375 }), "mobile")).toBe(true);
    expect(tookSize(page({ width: 800 }), "mobile")).toBe(false);
  });
});

describe("in words", () => {
  it("says the problems and asks for a fix, with nothing from the page that breaks out", () => {
    const problems = problemsOf({ tablet: page({ misfits: [pick] }), mobile: page({ misfits: [table] }) });
    expect(problems.map((it) => [it.mode, misfitSays(it.misfit)])).toEqual([["mobile", "Table 150 px too wide"], ["tablet", "Link text cut off"]]);
    expect(fitAsk(problems, "http://a/pricing")).toBe(
      "On mobile (390 px) the table `table.plans` is 150 px wider than the screen.\nOn tablet (820 px) the text of the link `a.pick Ignore` is cut off.\nPlease fix them on /pricing.",
    );
  });
});

it("names a problem in several places by what they share", () => {
  expect(fitAsk([{ mode: "tablet", misfit: { ...pick, tag: "button", selector: "article:nth-of-type(1) > a", boxes: [pick.boxes[0], pick.boxes[0]] } }], "http://a/")).toBe("On tablet (820 px) the text of the button `a.pick` (2 places) is cut off.\nPlease fix it on /.");
});

describe("one scroll place", () => {
  it("uses the parts every size has, in order, and skips parts beside each other", () => {
    const small = page({ height: 3000, places: [["a", 0], ["b", 600], ["c", 1200], ["only", 1500], ["d", 2000]] });
    const large = page({ width: 1440, height: 1500, places: [["a", 0], ["b", 500], ["c", 510], ["d", 900]] });
    const [s, l] = stopsOf([small, large]);
    expect([s, l]).toEqual([[0, 600, 2000, 3000], [0, 500, 900, 1500]]);
    expect(topAt(l, placeAt(s, 1300))).toBe(700);
    expect(placeAt(s, topAt(s, 3))).toBe(3);
  });
  it("gives each column its least width when there is little room", () => {
    expect(columnWidths(200)).toEqual({ mobile: 168, tablet: 226, desktop: 300 });
    const wide = columnWidths(1000);
    expect(wide.mobile + wide.tablet + wide.desktop).toBeLessThanOrEqual(1000 - 28);
    expect(columnWidths(9000).mobile).toBe(390);
  });
  it("finds the turn it was asked in", () => {
    const runs = new Map([["r1", { from: 10, to: 20 }], ["r2", { from: 20, to: null }]]);
    expect([5, 15, 25].map((at) => rowOfTime(runs, at))).toEqual([null, "r1", "r2"]);
  });
});
