// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["design-describe.js", "design-layer.js", "design-mode.js"].map((name) => readFileSync(join(here, "..", name), "utf8")).join("\n");

const PAGE = `
  <h1 id="title">One price for the whole studio</h1>
  <div class="plans" style="display: flex">
    <a class="cta" style="color: rgb(1, 2, 3)">Start free</a>
    <a class="cta">Choose Studio</a>
  </div>
  <label>Secret <input value="hunter2"></label>`;

const sent = [];
const last = () => sent.filter((m) => m.action === "design").at(-1);
let root;
const card = () => root.querySelector(".card");
const area = () => card().querySelector("textarea");
const pins = () => [...root.querySelectorAll(".pin")];
const run = (command) => globalThis.__lotusDesign.run(command);
const fire = (el, type, init = {}) => {
  const Kind = type.startsWith("key") ? KeyboardEvent : MouseEvent;
  const event = new Kind(type, { bubbles: true, cancelable: true, composed: true, ...init });
  el.dispatchEvent(event);
  return event;
};
/** A click on the page, then the answer that its picture was taken. */
const point = (el, init) => {
  const event = fire(el, "click", init);
  vi.advanceTimersByTime(50);
  if (last()?.open) run({ do: "shot", id: last().open });
  return event;
};
const write = (text) => {
  area().value = text;
  fire(area(), "input");
  vi.advanceTimersByTime(200);
};
const $ = (selector) => document.querySelector(selector);

describe("design mode", () => {
  beforeAll(() => {
    vi.useFakeTimers();
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      return (root = attach.call(this, { ...init, mode: "open" }));
    };
    Element.prototype.scrollIntoView = vi.fn();
    // jsdom lays nothing out.
    Element.prototype.getBoundingClientRect = () => ({ x: 20, y: 60, left: 20, top: 60, right: 120, bottom: 80, width: 100, height: 20 });
    globalThis.__TAURI_INTERNALS__ = { invoke: vi.fn(async (_, { payload }) => void sent.push(JSON.parse(payload))) };
    (0, eval)(source);
  });

  beforeEach(() => {
    document.body.innerHTML = PAGE;
    sent.length = 0;
    run({ do: "start", picking: true, synthetic: true });
  });

  afterEach(() => {
    run({ do: "remove", ids: (last()?.notes ?? []).map((n) => n.id) });
    run({ do: "settle" });
    run({ do: "start", picking: false });
  });

  it("opens a card on the clicked element, and the page does not see the click", () => {
    const heard = vi.fn();
    $("#title").addEventListener("click", heard);
    expect(point($("#title")).defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    expect(card().querySelector(".cr").textContent).toBe("h1");
    write("Too long");
    expect(last().notes).toMatchObject([{ text: "Too long", els: [{ selector: "#title", tag: "h1", text: "One price for the whole studio" }] }]);
  });

  it("asks for the element's picture before it draws the card", () => {
    fire($("#title"), "click");
    vi.advanceTimersByTime(50);
    expect(last().shoot).toMatchObject({ id: last().open });
    expect(card()).toBeNull();
    vi.advanceTimersByTime(500);
    expect(card(), "Lotus never answered").not.toBeNull();
  });

  it("ignores a page's own made-up clicks", () => {
    run({ do: "start", picking: true, synthetic: false });
    fire($("#title"), "click");
    vi.advanceTimersByTime(500);
    expect(sent).toEqual([]);
  });

  it("numbers the notes and drops an empty one", () => {
    point($("#title"));
    write("Shorter");
    point($(".cta"));
    expect(pins().map((p) => p.textContent)).toEqual(["1", "2"]);
    fire(area(), "keydown", { key: "Enter" });
    expect(card()).toBeNull();
    expect(last().notes).toHaveLength(1);
    expect(pins()).toHaveLength(1);
  });

  it("changes the look live, says what it was, and puts it back without a trace", () => {
    const cta = $(".cta");
    const before = cta.style.cssText;
    point(cta);
    const input = card().querySelector('input[data-key="paddingX"]');
    input.value = "22";
    fire(input, "input");
    expect(cta.style.getPropertyValue("padding-left")).toBe("22px");
    vi.advanceTimersByTime(200);
    expect(last().notes[0].changes).toEqual({ paddingX: { from: 0, to: 22 } });
    run({ do: "original", on: true });
    expect(cta.style.getPropertyValue("padding-left")).toBe("");
    run({ do: "original", on: false });
    expect(cta.style.getPropertyValue("padding-left")).toBe("22px");
    fire(card().querySelector(".undo"), "click");
    expect(cta.style.cssText).toBe(before);
    expect(last().notes[0].changes).toEqual({});
  });

  it("leaves a value the page wrote after the try-out", () => {
    const cta = $(".cta");
    point(cta);
    const input = card().querySelector('input[data-key="radius"]');
    input.value = "8";
    fire(input, "input");
    cta.style.setProperty("border-radius", "12px");
    run({ do: "remove", ids: [last().open] });
    expect(cta.style.getPropertyValue("border-radius")).toBe("12px");
  });

  it("adds more elements with Shift, and they wear the same change", () => {
    const [first, second] = document.querySelectorAll(".cta");
    point(first);
    const input = card().querySelector('input[data-key="size"]');
    input.value = "18";
    fire(input, "input");
    fire(second, "click", { shiftKey: true });
    expect(second.style.getPropertyValue("font-size")).toBe("18px");
    expect(last().notes[0].els).toHaveLength(2);
    expect(pins().map((p) => p.textContent)).toEqual(["1", "1"]);
  });

  it("rewrites words in place and keeps the page's own text node", () => {
    const title = $("#title");
    const node = title.firstChild;
    point(title);
    fire(title, "dblclick");
    expect(title.getAttribute("contenteditable")).toBe("true");
    title.textContent = "Simple pricing";
    fire(title, "keydown", { key: "Enter" });
    expect(title.firstChild).toBe(node);
    expect(title.textContent).toBe("Simple pricing");
    expect(last().notes[0].words).toEqual({ from: "One price for the whole studio", to: "Simple pricing" });
    run({ do: "remove", ids: [last().notes[0].id] });
    expect(title.textContent).toBe("One price for the whole studio");
  });

  it("never sends what a field holds", () => {
    point($("label"));
    expect(JSON.stringify(sent)).not.toContain("hunter2");
  });

  it("keeps a sent try-out until the page's own styles change", async () => {
    const cta = $(".cta");
    point(cta);
    const input = card().querySelector('input[data-key="radius"]');
    input.value = "8";
    fire(input, "input");
    vi.advanceTimersByTime(200);
    run({ do: "keep", numbers: {}, seen: last().rev });
    expect(card()).toBeNull();
    expect(pins()[0].className).toContain("wait");
    expect(cta.style.getPropertyValue("border-radius")).toBe("8px");
    document.head.append(document.createElement("style"));
    await Promise.resolve();
    expect(cta.style.getPropertyValue("border-radius")).toBe("");
    expect(pins()).toHaveLength(0);
  });

  it("does not take a brand new note for a sent one", () => {
    point($("#title"));
    write("Shorter");
    run({ do: "keep", numbers: {}, seen: 0 });
    expect(card()).not.toBeNull();
  });

  it("puts the notes and their changes back on a new document", () => {
    const d = { selector: "#title", tag: "h1", name: "h1" };
    run({ do: "start", picking: false, synthetic: true, numbers: { a: 3 }, notes: [{ id: "a", url: location.href, text: "Hi", words: null, changes: { size: { from: 30, to: 40 } }, els: [d] }] });
    expect($("#title").style.getPropertyValue("font-size")).toBe("40px");
    expect(pins().map((p) => p.textContent)).toEqual(["3"]);
    document.body.innerHTML = PAGE;
    vi.advanceTimersByTime(400);
    expect($("#title").style.getPropertyValue("font-size"), "a redraw replaced the element").toBe("40px");
    run({ do: "remove", ids: ["a"] });
  });

  it("closes the card on Esc, and stops picking on the next one", () => {
    point($("#title"));
    write("Shorter");
    fire(document.body, "keydown", { key: "Escape" });
    expect(card()).toBeNull();
    expect(last().picking).toBe(true);
    fire(document.body, "keydown", { key: "Escape" });
    expect(last().picking).toBe(false);
    expect(fire($("#title"), "click").defaultPrevented).toBe(false);
  });

  it("asks Lotus to send on ⌘Enter", () => {
    point($("#title"));
    write("Shorter");
    fire(area(), "keydown", { key: "Enter", metaKey: true });
    expect(last()).toMatchObject({ send: true, open: null, notes: [{ text: "Shorter" }] });
  });

  it("writes dictated words after the typed ones", () => {
    point($("#title"));
    write("Make it");
    const id = last().open;
    fire(card().querySelector(".mic"), "click");
    expect(sent.at(-1)).toEqual({ action: "dictate", id, on: true });
    run({ do: "voice", id, state: "on" });
    run({ do: "voice", id, state: "on", text: "much" });
    run({ do: "voice", id, state: "off", text: "much shorter" });
    expect(area().value).toBe("Make it much shorter");
  });
});
