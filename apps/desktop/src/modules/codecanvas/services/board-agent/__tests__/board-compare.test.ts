import { describe, expect, it } from "vitest";
import { addressIn, comparePages, fixAsk, isOtherPage, readSeen, sayDifference, webAddress, type SeenPage, type SeenPart } from "../board-compare";

const words = { size: 15, weight: "400", colour: "#1d1418", font: "Inter", spacing: 0, line: "", slant: "" };
const paint = { fill: "#ffffff", image: "", radius: "12", border: 1, edge: "#e3d8dc", shadow: "", opacity: 1 };
const text = (t: string, x: string, b: SeenPart["b"], l = {}): SeenPart => ({ k: "text", t, x, b, l: { ...words, ...l } });
const box = (t: string, x: string, b: SeenPart["b"], l = {}): SeenPart => ({ k: "box", t, x, b, l: { ...paint, ...l } });
const page = (parts: SeenPart[], more: Partial<SeenPage> = {}): SeenPage => ({ url: "http://localhost:5173/login", width: 340, height: 520, view: 520, paper: "#ffffff", busy: false, parts, ...more });
const says = (a: SeenPage, b: SeenPage) => comparePages(a, b).map(sayDifference);

const design = page([
  text("h1", "Sign in", [28, 42, 62, 24], { size: 22 }),
  text("label", "Email", [28, 118, 38, 18]),
  box("input", "Email", [28, 144, 284, 44]),
  text("label", "Password", [28, 206, 68, 18]),
  box("input", "Password", [28, 232, 284, 44]),
  box("button", "Sign in", [28, 302, 284, 52], { fill: "#7a2e4d", border: 0, edge: "" }),
  text("button", "Sign in", [146, 319, 48, 18], { colour: "#ffffff" }),
  text("a", "Forgot your password?", [92, 370, 156, 18]),
]);
/** The design with some parts changed, by index. */
const but = (changes: Record<number, Partial<SeenPart>>): SeenPage => page(design.parts.map((part, i) => ({ ...part, ...changes[i], l: { ...part.l, ...changes[i]?.l } })));
const down = (from: number, by: number, more: Record<number, Partial<SeenPart>> = {}) =>
  but({ ...Object.fromEntries(design.parts.flatMap((part, i) => (i >= from ? [[i, { b: [part.b[0], part.b[1] + by, part.b[2], part.b[3]] as SeenPart["b"] }]] : []))), ...more });

describe("comparePages", () => {
  it("finds nothing between two pages that look the same, however they are built", () => {
    expect(says(design, but({}))).toEqual([]);
    // Half a pixel, and a colour that went through oklch.
    expect(says(design, but({ 1: { b: [28, 118.4, 38.3, 18] }, 5: { l: { fill: "#7b2e4c" } } }))).toEqual([]);
  });

  it("lets see-through colours come back rounded, and still sees a real change", () => {
    const glow = (colour: string) => `${colour} 0px 10px 15px -3px, ${colour} 0px 4px 6px -4px`;
    const base = but({ 2: { l: { edge: "#ffffff1a" } }, 5: { l: { shadow: glow("#05df7233") } } });
    const code = (edge: string, shadow: string) => says(base, but({ 2: { l: { edge } }, 5: { l: { shadow } } }));
    expect(code("#f5f5f51a", glow("#05e17333"))).toEqual([]);
    expect(code("#90a1b91a", glow("#05df7266"))).toEqual(["Input line colour is #90a1b91a, should be #ffffff1a", "Button shadow is not the same"]);
    expect(code("#ffffff1a", "#05df7233 0px 10px 15px -3px")).toEqual(["Button shadow is not the same"]);
  });

  it("names the size, not what moved because of it", () => {
    // A button 3 px shorter: its words go up by half, the link below by all of it.
    const code = but({ 5: { b: [28, 302, 284, 49] }, 6: { b: [146, 317.5, 48, 18] }, 7: { b: [92, 367, 156, 18] } });
    expect(says(design, code)).toEqual(["Button height is 49, should be 52"]);
  });

  it("sees one pixel", () => {
    const code = but({ 5: { b: [28, 302, 284, 53] }, 6: { b: [146, 319.5, 48, 18] }, 7: { b: [92, 371, 156, 18] } });
    expect(says(design, code)).toEqual(["Button height is 53, should be 52"]);
  });

  it("names one gap once", () => {
    expect(says(design, down(3, 8))).toEqual(["Label “Password” place is 8 px too low"]);
  });

  it("names looks", () => {
    const code = but({ 0: { l: { size: 20 } }, 2: { l: { radius: "8" } }, 4: { l: { radius: "8" } }, 5: { l: { fill: "#111827" } } });
    expect(says(design, code)).toEqual(["Title text size is 20, should be 22", "Input radius (2 places) is 8, should be 12", "Button colour is #111827, should be #7a2e4d"]);
  });

  it("says where each one is on the real page", () => {
    const code = but({ 2: { b: [28, 144, 284, 44], l: { radius: "8" } }, 4: { b: [28, 232, 284, 44], l: { radius: "8" } }, 5: { b: [28, 302, 284, 49] }, 6: { b: [146, 317.5, 48, 18] }, 7: { b: [92, 367, 156, 18] } });
    expect(comparePages(design, code)).toMatchObject([
      { what: "Input radius", is: "8", should: "12", places: [[28, 144, 284, 44], [28, 232, 284, 44]] },
      { what: "Button height", is: "49", should: "52", places: [[28, 302, 284, 49]] },
    ]);
    const lost = comparePages(design, page(design.parts.filter((_, i) => i !== 7)));
    expect(lost).toMatchObject([{ lost: true, places: [[92, 370, 156, 18]] }]);
  });

  it("knows another font by its width", () => {
    expect(says(design, but({ 7: { b: [89, 370, 163, 18], l: { font: "Arial" } } }))).toEqual(["Link font is Arial, should be Inter"]);
  });

  it("names what is missing, what is extra and other words", () => {
    const code = page([...but({ 7: { x: "Forgot password?", b: [105, 370, 130, 18] } }).parts.filter((_, i) => i !== 1), text("p", "Welcome back", [28, 460, 90, 18])]);
    expect(says(design, code)).toEqual(["Link words are “Forgot password?”, should be “Forgot your password?”", "Label “Email” is not on the page", "Text “Welcome back” is not in the design"]);
  });

  it("does not blame a card for growing with what is in it", () => {
    const card = (h: number) => box("div", "Total Pay", [20, 20, 300, h]);
    const a = page([card(120), text("p", "Total", [36, 36, 40, 18]), box("button", "Pay", [36, 80, 268, 44])]);
    const b = page([card(130), text("p", "Total", [36, 36, 40, 18]), box("button", "Pay", [36, 80, 268, 54])]);
    expect(says(a, b)).toEqual(["Button height is 54, should be 44"]);
  });

  it("sees another page colour, and another page", () => {
    expect(says(design, page(design.parts, { paper: "#f5f5f5" }))).toEqual(["Page colour is #f5f5f5, should be #ffffff"]);
    expect(isOtherPage(design, but({}))).toBe(false);
    expect(isOtherPage(design, page([text("h1", "404", [28, 42, 62, 24])]))).toBe(true);
  });
});

describe("the address", () => {
  it("is taken from the agent's reply", () => {
    expect(addressIn("Page: http://localhost:5173/login\n\nI changed 3 files.")).toBe("http://localhost:5173/login");
    expect(addressIn("**Page:** `http://localhost:5173/login`.")).toBe("http://localhost:5173/login");
    expect(addressIn("Page: [http://localhost:3000/a](http://localhost:3000/a)")).toBe("http://localhost:3000/a");
    expect(addressIn("It is at http://127.0.0.1:4000/#/login, have a look")).toBe("http://127.0.0.1:4000/#/login");
    expect(addressIn("It is at /login")).toBeNull();
  });

  it("is never one outside this computer", () => {
    expect(addressIn("Page: https://example.com/login")).toBeNull();
    expect(addressIn("Page: http://localhost.example.com/")).toBeNull();
  });

  it("may be typed short", () => {
    expect(webAddress(" localhost:5173/login ")).toBe("http://localhost:5173/login");
    expect(webAddress("/login")).toBeNull();
    expect(webAddress("javascript:alert(1)")).toBeNull();
  });
});

it("asks for a fix in a message a terminal can take", () => {
  const all = Array.from({ length: 60 }, (_, i) => ({ what: `Label “Something long number ${i}” place`, says: "is 8 px too low", at: [28, i * 40, 60, 18] as SeenPart["b"], times: 1, places: [] }));
  const ask = fixAsk({ title: "Login form", w: 340, h: 520 }, "/tmp/login-form.html", "http://localhost:5173/login", all);
  expect(ask).toMatch(/and \d+ more/);
  expect(new TextEncoder().encode(ask).length).toBeLessThan(2_400);
});

it("reads only what it knows", () => {
  const json = new TextEncoder().encode(JSON.stringify({ url: "http://localhost/", width: 340, height: 520, view: 520, paper: "#fff", parts: [{ k: "text", t: "p", x: "Hi", b: [1, 2, 3, "4"], l: { size: 15, odd: {} } }, { k: "odd" }, 7] }));
  const bytes = new Uint8Array(4 + json.length);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4);
  expect(readSeen(bytes.buffer)?.page.parts).toEqual([{ k: "text", t: "p", x: "Hi", b: [1, 2, 3, 0], l: { size: 15 } }]);
  expect(readSeen(new ArrayBuffer(2))).toBeNull();
});
