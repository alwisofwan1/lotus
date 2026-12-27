// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["design-describe.js", "page-fits.js", "page-proof.js"].map((name) => readFileSync(join(here, "..", name), "utf8")).join("\n");

/** jsdom lays nothing out: `data-b` is left, top, width, height, and `data-w` the width of the content. */
function lay() {
  const nums = (el) => (el.dataset?.b ?? "0,0,300,20").split(",").map(Number);
  Element.prototype.getBoundingClientRect = function () {
    const [left, top, width, height] = nums(this);
    return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height };
  };
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get() { return this === document.documentElement ? 390 : nums(this)[2]; } });
  Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get() { return Number(this.dataset?.w ?? nums(this)[2]); } });
  Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: () => 1000 });
}
const read = (html) => {
  document.body.innerHTML = html;
  const page = JSON.parse(globalThis.__lotusProof.read([], true));
  globalThis.__lotusProof.done();
  return page;
};
const kinds = (html) => read(html).faults.map((it) => [it.kind, it.name, it.over, it.boxes.length]);

beforeAll(() => {
  lay();
  (0, eval)(source);
});

describe("what does not fit", () => {
  it("names the outermost element past the edge, not its insides", () => {
    const page = read(`<main><table class="plans" data-b="20,100,520,200"><tr data-b="20,100,520,40"><td data-b="400,100,140,40">x</td></tr></table></main>`);
    expect(page.faults).toEqual([{ kind: "wide", tag: "table", name: "table.plans", selector: "table.plans", over: 150, boxes: [[20, 100, 520, 200]] }]);
    expect(page).toMatchObject({ width: 390, height: 1000 });
    expect(page.root).toBeUndefined();
  });

  it("counts the same text cut off in three buttons as one problem", () => {
    const button = `<a class="pick" style="overflow-x:hidden" data-b="0,0,100,40" data-w="140">Try it for a month</a>`;
    expect(kinds(button + button + button)).toEqual([["cut", "a.pick", 40, 3]]);
  });

  it("sees words that run past a box that fits", () => {
    expect(kinds(`<h1 data-b="20,0,350,40" data-w="420">Longword</h1>`)).toEqual([["wide", "h1", 50, 1]]);
  });

  it("leaves alone what is meant: scrollers, drawers, ellipses, decoration, hidden things", () => {
    expect(
      kinds(`
      <div style="overflow-x:auto"><table data-b="0,0,900,40"><tr><td>x</td></tr></table></div>
      <nav style="position:fixed" data-b="390,0,300,800">Menu</nav>
      <p style="overflow-x:hidden;text-overflow:ellipsis" data-w="900">A long title</p>
      <i data-b="300,0,300,300"></i>
      <div style="display:none"><p data-b="0,0,900,20">x</p></div>
      <div style="opacity:0"><p data-b="0,0,900,20">x</p></div>`),
    ).toEqual([]);
  });

  it("looks inside a wrapper that hides the overflow of the whole page", () => {
    expect(kinds(`<div style="overflow-x:hidden" data-b="0,0,390,1000"><table data-b="0,0,500,40"><tr><td>x</td></tr></table></div>`)).toEqual([["wide", "table", 110, 1]]);
  });

  it("tells where the parts start, by a path that is the same at every width", () => {
    expect(read(`<header data-b="0,0,390,80">a</header><main><section id="faq" data-b="0,300,390,80"><h2 data-b="0,310,390,20">q</h2></section></main>`).places).toEqual([["0", 0], ["#faq", 300], ["#faq/0", 310]]);
  });

  it("guesses which fields and buttons are stretched, and leaves alone what is often that wide", () => {
    const wide = `data-b="20,100,900,44"`;
    const { stretched, faults } = read(`
      <input id="email" ${wide}><input id="password" type="password" ${wide}><button id="go" style="background-color:#7a2d4a;text-align:center" ${wide}>Sign in</button>
      <input type="search" ${wide}><input type="range" ${wide}><button style="text-align:left;background-color:#eee" ${wide}>A row</button>
      <button style="text-align:center" ${wide}>No fill</button><button style="background-color:#eee;text-align:center" data-b="20,0,900,200">A card</button>
      <input style="visibility:hidden" ${wide}><input data-b="20,0,400,44">`);
    expect(stretched).toEqual([{ tag: "input", width: 900, boxes: [[20, 100, 900, 44], [20, 100, 900, 44]], selector: "#email, #password" }, { tag: "button", width: 900, boxes: [[20, 100, 900, 44]], selector: "#go" }]);
    expect(faults.every((it) => it.kind === "wide")).toBe(true);
  });
});
