// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["design-describe.js", "page-parts.js", "page-hover.js", "page-proof.js"].map((name) => readFileSync(join(here, "..", name), "utf8")).join("\n");
const colour = (selector) => getComputedStyle(document.querySelector(selector)).color;
const page = (css, html) => {
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = html;
};

beforeAll(() => (0, eval)(source));
beforeEach(() => globalThis.__lotusHover.off());

describe("the page with the mouse on every part", () => {
  it("shows the hover looks, tells the page nothing, and leaves it as it was", () => {
    page("a { color: rgb(1, 1, 1); } a:hover { color: rgb(2, 2, 2); } .g:hover b { color: rgb(3, 3, 3); }", "<a>x</a><p class=\"g\"><b>y</b></p>");
    const heard = vi.fn();
    for (const type of ["mouseover", "mouseenter", "mousemove", "pointerenter", "pointerover"]) document.addEventListener(type, heard, true);
    const before = document.body.innerHTML;
    // Twice, as Lotus reads a page again and again: a rule is changed once.
    globalThis.__lotusHover.on();
    globalThis.__lotusHover.on();
    expect([colour("a"), colour("b")]).toEqual(["rgb(2, 2, 2)", "rgb(3, 3, 3)"]);
    expect(document.styleSheets[0].cssRules[1].selectorText.match(/data-lotus-hover/g)).toHaveLength(1);
    globalThis.__lotusHover.off();
    expect([colour("a"), document.body.innerHTML]).toEqual(["rgb(1, 1, 1)", before]);
    expect(heard).not.toHaveBeenCalled();
  });

  it("leaves a class that is only named hover alone", () => {
    page(".hover\\:red:hover { color: rgb(2, 2, 2); }", "<a class=\"hover:red\">x</a>");
    globalThis.__lotusHover.on();
    expect(colour("a")).toBe("rgb(2, 2, 2)");
  });

  it("keeps menus shut, and says that there are some", () => {
    page(".menu { display: none; position: absolute; } nav:hover .menu { display: block; } .row b { display: none; } .row:hover b { display: inline; }", "<nav><div class=\"menu\" style=\"display: \">m</div></nav><p class=\"row\"><b>delete</b></p>");
    expect(globalThis.__lotusHover.on()).toEqual({ blind: false, opens: true });
    expect(["div", "b"].map((it) => getComputedStyle(document.querySelector(it)).display)).toEqual(["none", "inline"]);
    globalThis.__lotusHover.off();
    expect(document.querySelector(".menu").style.display).toBe("");
  });

  it("is off again once the picture is taken, and off for every other reading", () => {
    page("", "<a>x</a>");
    expect(JSON.parse(globalThis.__lotusProof.read([], false, true, true))).toMatchObject({ opens: false, blind: false });
    expect(document.querySelector("a").hasAttribute("data-lotus-hover")).toBe(true);
    globalThis.__lotusProof.done();
    expect(JSON.parse(globalThis.__lotusProof.read([], false, true)).opens).toBeUndefined();
    expect(document.querySelector("a").hasAttribute("data-lotus-hover")).toBe(false);
  });
});
