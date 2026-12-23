// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["page-hands.js", "canvas-inspect.js", "element-inspect.js"].map((file) => readFileSync(join(here, "..", file), "utf8")).join("\n");
const act = (action) => globalThis.__lotusInspect.execute(action);

describe("page-hands", () => {
  beforeAll(() => {
    (0, eval)(source);
  });
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("shadow roots and frames", () => {
    beforeEach(() => {
      document.body.innerHTML = `<div id="host"><b>Slotted</b></div><iframe id="f" title="Pay"></iframe>`;
      const root = document.querySelector("#host").attachShadow({ mode: "open" });
      root.innerHTML = `<style>p{color:red}</style><p>In shadow</p><label for="n">Shadow name</label><input id="n"><button>Shadow save</button><slot></slot>`;
      document.querySelector("#f").contentDocument.body.innerHTML = `<p>In frame</p><button>Frame save</button>`;
    });

    it("shows what is inside them, and gives it refs", () => {
      const snap = globalThis.__lotusInspect.buildSnapshot("1");
      expect(snap.tree).toMatch(/button "Shadow save" \[ref=e\d+\]/);
      expect(snap.tree).toMatch(/textbox "Shadow name" \[ref=e\d+\]/);
      expect(snap.tree).toMatch(/iframe "Pay"\n {2}- button "Frame save" \[ref=e\d+\]/);
      expect(snap.text).toContain("In shadow");
      expect(snap.text).toContain("In frame");
      expect(snap.text).not.toContain("color:red");
      expect(globalThis.__lotusInspect.buildSearch("2", "frame save", 5).results[0].kind).toBe("element");
    });

    it("clicks and types there", () => {
      const seen = [];
      const root = document.querySelector("#host").shadowRoot;
      root.querySelector("button").addEventListener("click", () => seen.push("shadow"));
      document.querySelector("#f").contentDocument.querySelector("button").addEventListener("click", () => seen.push("frame"));
      expect(act({ type: "click", label: "Shadow save" }).ok).toBe(true);
      expect(act({ type: "click", label: "Frame save" }).ok).toBe(true);
      expect(act({ type: "type", label: "Shadow name", text: "Acme" }).ok).toBe(true);
      expect(seen).toEqual(["shadow", "frame"]);
      expect(root.querySelector("input").value).toBe("Acme");
    });

    it("a ref into a frame that is gone is stale", () => {
      const ref = /button "Frame save" \[ref=(e\d+)\]/.exec(globalThis.__lotusInspect.buildSnapshot("1").tree)[1];
      document.querySelector("#f").remove();
      expect(act({ type: "click", ref }).error).toContain("no longer in the document");
    });

    it("says a frame of another site cannot be read", () => {
      Object.defineProperty(document.querySelector("#f"), "contentDocument", { get: () => null });
      const { tree } = globalThis.__lotusInspect.buildSnapshot("1");
      expect(tree).toContain(`iframe "Pay" [another site`);
      expect(tree).not.toContain("Frame save");
    });
  });

  describe("whether a click reaches the element (with a layout)", () => {
    let hit = null;
    const own = document.elementFromPoint;
    const box = (el, x, y, width, height) => {
      el.getClientRects = () => [{ left: x, top: y, width, height }];
    };
    beforeEach(() => {
      document.documentElement.getClientRects = () => [{}];
      document.elementFromPoint = () => hit;
    });
    afterEach(() => {
      delete document.documentElement.getClientRects;
      document.elementFromPoint = own;
    });

    it("names what covers it", () => {
      document.body.innerHTML = `<button id="b">Buy</button><div id="wall" class="cookies">Accept cookies</div>`;
      box(document.querySelector("#b"), 0, 0, 40, 20);
      hit = document.querySelector("#wall");
      const out = act({ type: "click", label: "Buy" });
      expect(out.ok).toBe(false);
      expect(out.error).toContain(`<div id="wall" class="cookies"> “Accept cookies” covers it`);
    });

    it("counts a hit on something inside it", () => {
      document.body.innerHTML = `<button id="b"><span id="s">Buy</span></button>`;
      box(document.querySelector("#b"), 0, 0, 40, 20);
      hit = document.querySelector("#s");
      expect(act({ type: "click", label: "Buy" }).ok).toBe(true);
    });

    it("reaches a hidden tick box through its label", () => {
      document.body.innerHTML = `<label id="l"><input id="c" type="checkbox"><span id="s">Terms</span></label>`;
      box(document.querySelector("#l"), 0, 0, 80, 20);
      hit = document.querySelector("#s");
      expect(act({ type: "click", label: "Terms" }).ok).toBe(true);
      expect(document.querySelector("#c").checked).toBe(true);
    });

    it("refuses an element with no size", () => {
      document.body.innerHTML = `<button id="b">Buy</button>`;
      expect(act({ type: "click", label: "Buy" }).error).toContain("no size on screen");
    });
  });

  describe("steps that cannot work say so", () => {
    it.each([
      [`<fieldset disabled><button>Save</button></fieldset>`, { type: "click" }, "disabled"],
      [`<div aria-disabled="true"><button>Save</button></div>`, { type: "click" }, "disabled"],
      [`<input aria-label="Save" readonly>`, { type: "type", text: "x" }, "read-only"],
      [`<button>Save</button>`, { type: "type", text: "x" }, "not a text field"],
      [`<select aria-label="Save"><option>A</option></select>`, { type: "click" }, "select_option"],
      [`<button>Save</button>`, { type: "press_key", key: "Hyper+x" }, "Unknown modifier"],
      [`<button>Save</button>`, { type: "press_key", key: "Entr" }, "Unknown key"],
    ])("%s", (html, action, why) => {
      document.body.innerHTML = html;
      const out = act({ ...action, label: "Save" });
      expect(out.ok).toBe(false);
      expect(out.error).toContain(why);
    });
  });

  it("a label must name one control; its whole name wins over a part", () => {
    document.body.innerHTML = `<button>Save</button><button>Save as</button><button>Save all</button>`;
    expect(act({ type: "click", label: "save" }).ok).toBe(true);
    expect(act({ type: "click", label: "Save a" }).error).toContain("2 controls match");
    expect(act({ type: "click", label: "Print" }).error).toContain("no visible control");
  });

  it("reports what a field holds when the page changed what was typed", () => {
    document.body.innerHTML = `<input id="i" aria-label="Phone">`;
    const i = document.querySelector("#i");
    i.addEventListener("input", () => (i.value = i.value.slice(0, 3)));
    expect(act({ type: "type", label: "Phone", text: "08123" }).note).toContain("“081”");
  });

  it("fills a list in a form by its option, next to text fields", () => {
    document.body.innerHTML = `<input aria-label="Name"><select aria-label="City"><option value="jkt">Jakarta</option><option value="bdg">Bandung</option></select>`;
    const out = act({ type: "fill_form", fields: [{ label: "Name", value: "Acme" }, { label: "City", value: "Bandung" }] });
    expect(out).toMatchObject({ ok: true, filled: 2 });
    expect(document.querySelector("select").value).toBe("bdg");
    expect(act({ type: "select_option", label: "City", values: ["Medan"] }).ok).toBe(false);
    expect(document.querySelector("select").value).toBe("bdg");
  });

  describe("keys do what they do for a person", () => {
    it("Tab moves on, Shift+Tab goes back, past what is disabled", () => {
      document.body.innerHTML = `<input id="a" aria-label="A"><button disabled>x</button><button id="b">B</button>`;
      act({ type: "press_key", label: "A", key: "Tab" });
      expect(document.activeElement.id).toBe("b");
      act({ type: "press_key", key: "Shift+Tab" });
      expect(document.activeElement.id).toBe("a");
    });

    it("Enter presses a button; a page that handles the key itself stops it", () => {
      document.body.innerHTML = `<button id="b">B</button>`;
      let clicks = 0;
      const b = document.querySelector("#b");
      b.addEventListener("click", () => (clicks += 1));
      act({ type: "press_key", label: "B", key: "Enter" });
      expect(clicks).toBe(1);
      b.addEventListener("keydown", (e) => e.preventDefault());
      act({ type: "press_key", label: "B", key: "Enter" });
      expect(clicks).toBe(1);
    });

    it("gives the page the key as a browser names it", () => {
      const seen = [];
      const on = (e) => seen.push([e.key, e.code, e.keyCode, e.shiftKey]);
      document.addEventListener("keydown", on);
      for (const key of ["escape", "Shift+a", "Space"]) act({ type: "press_key", key });
      document.removeEventListener("keydown", on);
      expect(seen).toEqual([["Escape", "Escape", 27, false], ["A", "KeyA", 65, true], [" ", "Space", 32, false]]);
    });
  });

  describe("inspect", () => {
    it("tells size, styles, contrast and the React component, never a value", () => {
      document.body.innerHTML = `<div style="background-color: rgb(255, 255, 255)"><button id="b" style="color: rgb(0, 0, 0); font-size: 14px">Save</button><input type="password" value="hunter2" aria-label="Password"></div>`;
      const b = document.querySelector("#b");
      function SaveButton() {}
      function Primitive() {}
      function Toolbar() {}
      b.__reactFiber$x = { type: "button", return: { type: SaveButton, _debugSource: { fileName: "/app/save.tsx", lineNumber: 7 }, return: { type: Primitive, return: { type: Toolbar, return: null } } } };
      const out = globalThis.__lotusElement.run("1", { label: "Save", styles: ["float", "bad name;"] });
      expect(out).toMatchObject({ ok: true, total: 1 });
      expect(out.elements[0]).toMatchObject({ element: "button", id: "b", text: "Save", components: ["SaveButton", "Toolbar"], source: "/app/save.tsx:7" });
      expect(out.elements[0].styles).toMatchObject({ "font-size": "14px", color: "rgb(0, 0, 0)" });
      expect(out.elements[0].styles).not.toHaveProperty("bad name;");
      expect(JSON.stringify(globalThis.__lotusElement.run("2", { selector: "input" }))).not.toContain("hunter2");
    });

    it("refuses a bad selector and one that matches nothing", () => {
      expect(globalThis.__lotusElement.run("1", { selector: ":::" }).error).toContain("not a CSS selector");
      expect(globalThis.__lotusElement.run("1", { selector: ".gone" }).error).toContain("Nothing on the page");
    });
  });
});
