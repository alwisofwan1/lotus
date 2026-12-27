// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["design-describe.js", "page-fits.js", "page-parts.js", "page-proof.js"].map((name) => readFileSync(join(here, "..", name), "utf8")).join("\n");

/** jsdom does not split `border-radius` into its corners. */
const round = (r) => ["top-left", "top-right", "bottom-right", "bottom-left"].map((corner) => `border-${corner}-radius:${r}`).join(";");
/** jsdom lays nothing out: `data-b` is left, top, width, height. Words are where their element is. */
function lay() {
  const box = (el) => {
    const [x, y, width, height] = (el.dataset?.b ?? "0,0,300,20").split(",").map(Number);
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  };
  Element.prototype.getBoundingClientRect = function () { return box(this); };
  Range.prototype.getClientRects = function () { return [box(this.startContainer.parentElement)]; };
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 340 });
}
const read = (html) => {
  document.body.innerHTML = html;
  return JSON.parse(globalThis.__lotusProof.read([], false, true));
};

beforeAll(() => {
  lay();
  (0, eval)(source);
});

describe("the parts one can see", () => {
  it("measures the button and its words, not what only holds them", () => {
    const { parts, paper, busy } = read(`<main><div><button style="background-color:rgb(122,45,74);border-width:0;${round("12px")};color:rgb(255,255,255);font-size:15px" data-b="28,302,284,52.04">Sign in</button></div></main>`);
    expect(parts.map((it) => [it.k, it.t, it.x, it.b])).toEqual([["box", "button", "Sign in", [28, 302, 284, 52]], ["text", "button", "Sign in", [28, 302, 284, 52]]]);
    expect(parts[0].l).toMatchObject({ fill: "#7a2d4a", radius: "12" });
    expect(parts[1].l).toMatchObject({ size: 15, colour: "#ffffff" });
    expect([paper, busy]).toEqual(["#ffffff", false]);
  });

  it("calls a round end the same, however it is written", () => {
    const pill = (radius) => read(`<div style="background-color:rgb(1,2,3);${round(radius)}" data-b="0,0,100,40"></div>`).parts[0].l.radius;
    expect([pill("20px"), pill("9999px")]).toEqual(["20", "20"]);
  });

  it("leaves out what nobody sees, and what the dev server lays on top", () => {
    const html = `<p style="display:none">a</p><p style="visibility:hidden">b</p><p style="opacity:0">c</p><p data-b="0,0,1,1">d</p><nextjs-portal>e</nextjs-portal><p>f</p>`;
    expect(read(html).parts.map((it) => it.x)).toEqual(["f"]);
  });

  it("takes the body's colour for the whole page, also when the body is short", () => {
    document.body.style.backgroundColor = "rgb(15,23,43)";
    document.body.dataset.b = "0,0,340,300";
    const { parts, paper } = read("");
    document.body.removeAttribute("style");
    delete document.body.dataset.b;
    expect([parts, paper]).toEqual([[], "#0f172b"]);
  });

  it("answers as before when nobody asks for the parts", () => {
    document.body.innerHTML = "<p>f</p>";
    expect(JSON.parse(globalThis.__lotusProof.read([], false)).parts).toBeUndefined();
  });
});
