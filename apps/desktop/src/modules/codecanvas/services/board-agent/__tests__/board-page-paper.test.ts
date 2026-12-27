import { afterEach, expect, it, vi } from "vitest";
import { paperOf } from "../board-page-paper";

/** jsdom lays nothing out: `data-box="x y w h"` says where an element is. */
function found(body: string, w = 400, h = 300) {
  vi.restoreAllMocks();
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = body;
  Object.defineProperty(doc, "defaultView", { value: window });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const [x, y, width, height] = (this.getAttribute("data-box") ?? "0 0 0 0").split(" ").map(Number);
    return new DOMRect(x, y, width, height);
  });
  // jsdom does not compute a fill.
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const looks = real(el);
    const fill = el.getAttribute("fill");
    return new Proxy(looks, { get: (of, key) => (key === "fill" ? fill ?? "rgb(0, 0, 0)" : Reflect.get(of, key)) });
  });
  return paperOf(doc, w, h).map(({ el, what }) => [el.id || el.localName, what]);
}
globalThis.DOMRect ??= class { constructor(public x: number, public y: number, public width: number, public height: number) {} get left() { return this.x; } get top() { return this.y; } get right() { return this.x + this.width; } get bottom() { return this.y + this.height; } } as never;
afterEach(() => vi.restoreAllMocks());

it("finds the box around everything, and leaves a card on it", () => {
  expect(found('<main id="all" data-box="0 0 400 300" style="background-color:#fff"><div id="card" data-box="40 40 320 200" style="background-color:#fff"><p data-box="50 50 90 20">Hi</p></div></main>')).toEqual([["all", "background-color"]]);
});

it("finds the rectangle at the back of a drawing, and no shape on it", () => {
  expect(found('<svg data-box="0 0 400 300"><rect id="back" data-box="0 0 400 300" fill="rgb(255, 255, 255)"/><g data-box="0 0 400 300"><circle data-box="10 10 50 50" fill="rgb(1, 2, 3)"/><rect id="veil" data-box="0 0 400 300" fill="rgb(9, 9, 9)"/></g></svg>')).toEqual([["back", "fill"]]);
});

it("takes no cover that lies over the page, and no picture", () => {
  expect(found('<p data-box="10 10 80 20">Under it</p><div id="veil" data-box="0 0 400 300" style="background-color:rgba(0,0,0,.4)"></div>')).toEqual([]);
  expect(found('<div data-box="0 0 400 300" style="background-image:url(data:x);background-color:#fff"></div>')).toEqual([]);
});
