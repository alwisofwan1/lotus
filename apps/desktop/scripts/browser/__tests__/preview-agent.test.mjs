// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const inspect = readFileSync(join(here, "..", "canvas-inspect.js"), "utf8");
const agent = readFileSync(join(here, "..", "preview-agent.js"), "utf8");

const WHO = { name: "Nami", color: "#6d4fd8" };

/** The snapshot refs of the elements the selectors find, from one snapshot. */
function refsOf(...selectors) {
  globalThis.__lotusInspect.buildSnapshot("r0");
  return selectors.map((selector) => {
    const wanted = document.querySelector(selector);
    for (const [ref, entry] of globalThis.__lotusRefs) {
      const el = typeof entry.value.deref === "function" ? entry.value.deref() : entry.value;
      if (el === wanted) return ref;
    }
    throw new Error(`no ref for ${selector}`);
  });
}

const refOf = (selector) => refsOf(selector)[0];

describe("preview-agent", () => {
  beforeAll(() => {
    // eslint-disable-next-line no-eval
    (0, eval)(inspect);
    // eslint-disable-next-line no-eval
    (0, eval)(agent);
    Element.prototype.scrollIntoView = () => {};
  });

  beforeEach(() => {
    document.body.innerHTML = "";
    globalThis.__lotusRefs = undefined;
  });

  it("asks for a password field, and never says the value", () => {
    document.body.innerHTML = `<label for="p">Password</label><input id="p" type="password" />`;
    const out = globalThis.__lotusAgent.prepare("1", { type: "type", ref: refOf("#p"), text: "hunter2" }, WHO);
    expect(out).toMatchObject({ action: "action-result", requestId: "1", ok: true, sensitive: "password" });
    expect(out.what).toBe("type in the “Password” field");
    expect(JSON.stringify(out)).not.toContain("hunter2");
  });

  it("asks for one-time codes and card fields by their hints", () => {
    document.body.innerHTML = `
      <input id="otp" autocomplete="one-time-code" aria-label="Code" />
      <input id="cc" name="cardnumber" placeholder="Card number" />
      <input id="name" name="company" placeholder="Company" />`;
    const ask = (sel) => globalThis.__lotusAgent.prepare("1", { type: "type", ref: refOf(sel), text: "x" }, WHO).sensitive;
    expect(ask("#otp")).toBe("password");
    expect(ask("#cc")).toBe("payment");
    expect(ask("#name")).toBeNull();
  });

  it("finds the sensitive field anywhere in a form fill", () => {
    document.body.innerHTML = `<input id="a" name="company" /><input id="b" name="cvc" aria-label="CVC" />`;
    const [a, b] = refsOf("#a", "#b");
    const fields = [{ ref: a, value: "Acme" }, { ref: b, value: "123" }];
    const out = globalThis.__lotusAgent.prepare("1", { type: "fill_form", fields }, WHO);
    expect(out.sensitive).toBe("payment");
    expect(out.what).toBe("type in the “CVC” field");
  });

  it("asks before a click that uploads or downloads a file", () => {
    document.body.innerHTML = `
      <input id="f" type="file" aria-label="Attach" />
      <a id="d" href="/report.pdf" download="report.pdf">Report</a>
      <button id="s">Save</button>`;
    const click = (sel) => globalThis.__lotusAgent.prepare("1", { type: "click", ref: refOf(sel) }, WHO);
    expect(click("#f")).toMatchObject({ sensitive: "file", what: "upload a file" });
    expect(click("#d")).toMatchObject({ sensitive: "file", what: "download “report.pdf”" });
    expect(click("#s")).toMatchObject({ sensitive: null, ok: true });
  });

  it("refuses a stale ref before anything moves", () => {
    document.body.innerHTML = `<button>Save</button>`;
    const out = globalThis.__lotusAgent.prepare("1", { type: "click", ref: "e999999" }, WHO);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/stale|unknown/);
  });

  it("draws a named cursor outside <body>, so the agent's snapshot never sees it", () => {
    document.body.innerHTML = `<button id="s">Save</button>`;
    globalThis.__lotusAgent.prepare("1", { type: "click", ref: refOf("#s") }, WHO);
    const host = document.querySelector("lotus-agent-cursor");
    expect(host).not.toBeNull();
    expect(host.parentElement).toBe(document.documentElement);
    expect(host.style.pointerEvents).toBe("none");
    const snap = globalThis.__lotusInspect.buildSnapshot("r2");
    expect(snap.text).not.toContain("Nami");
  });

  it("performs the action and returns a fresh snapshot", async () => {
    let clicked = 0;
    document.body.innerHTML = `<button id="s">Save</button>`;
    document.querySelector("#s").addEventListener("click", () => (clicked += 1));
    const out = await globalThis.__lotusAgent.perform("2", { type: "click", ref: refOf("#s") }, WHO);
    expect(clicked).toBe(1);
    expect(out).toMatchObject({ action: "action-result", requestId: "2", ok: true });
    expect(out.navigated).toBeUndefined();
    expect(out.snapshot).toBeTruthy();
  });

  it("says a click started loading another page, instead of describing the old one", async () => {
    document.body.innerHTML = `<a id="l" href="/page2.html">Page 2</a>`;
    document.querySelector("#l").addEventListener("click", (event) => {
      event.preventDefault(); // jsdom cannot load a page; the unload is what a real one does
      dispatchEvent(new Event("beforeunload"));
    });
    const out = await globalThis.__lotusAgent.perform("3", { type: "click", ref: refOf("#l") }, WHO);
    expect(out).toMatchObject({ ok: true, navigated: true });
    expect(out.note).toContain("another address");
    expect(out.snapshot).toBeUndefined();
  });

  it("snapshots a single-page app after its route changed, and says where it went", async () => {
    const start = location.href;
    document.body.innerHTML = `<button id="b">Next</button>`;
    document.querySelector("#b").addEventListener("click", () => {
      history.pushState({}, "", "/step-2");
      document.body.insertAdjacentHTML("beforeend", "<h1>Step 2</h1>");
    });
    const out = await globalThis.__lotusAgent.perform("4", { type: "click", ref: refOf("#b") }, WHO);
    expect(out.navigated).toBe(true);
    expect(out.note).toContain("/step-2");
    expect(out.snapshot.tree).toContain("Step 2");
    history.replaceState({}, "", start);
  });

  it("hovers a menu title that has no ref by its visible text, and the snapshot then shows the menu", async () => {
    document.body.innerHTML = `
      <nav><span>Home</span><span id="p">Products ▾<div id="m" style="display:none"><a href="/desktop">Desktop</a></div></span></nav>
      <p>Our products are great.</p>`;
    const p = document.querySelector("#p");
    p.addEventListener("mouseenter", () => (document.querySelector("#m").style.display = "block"));
    const closed = globalThis.__lotusInspect.buildSnapshot("h0");
    expect(closed.tree).not.toMatch(/link "Desktop"/);
    const out = await globalThis.__lotusAgent.perform("h1", { type: "hover", text: "products" }, WHO);
    expect(out.ok).toBe(true);
    expect(out.snapshot.tree).toMatch(/link "Desktop" \[ref=e\d+\]/);
  });

  it("says so when no visible element shows the hover text", async () => {
    document.body.innerHTML = `<div style="display:none">Secret menu</div>`;
    const out = await globalThis.__lotusAgent.perform("h2", { type: "hover", text: "Secret menu" }, WHO);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("No visible element");
  });

  it("draws its cursor on a page that enforces Trusted Types", () => {
    const own = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML");
    Object.defineProperty(ShadowRoot.prototype, "innerHTML", {
      configurable: true,
      get: own?.get,
      set() {
        throw new TypeError("This assignment requires a TrustedHTML");
      },
    });
    try {
      document.querySelector("lotus-agent-cursor")?.remove();
      document.body.innerHTML = `<input id="q" aria-label="Search">`;
      const out = globalThis.__lotusAgent.prepare("5", { type: "type", ref: refOf("#q"), text: "x" }, WHO);
      expect(out.ok).toBe(true);
      expect(document.querySelector("lotus-agent-cursor")).not.toBeNull();
    } finally {
      if (own) Object.defineProperty(ShadowRoot.prototype, "innerHTML", own);
    }
  });

  it("snapshots a single-page app only after it has drawn the new content, not at the address change", async () => {
    const start = location.href;
    document.body.innerHTML = `<button id="b">Search</button><p id="s"></p>`;
    document.querySelector("#b").addEventListener("click", () => {
      history.pushState({}, "", "/results?q=cats");
      // A spinner that ticks while the results load, as a real app does.
      let ticks = 0;
      const spin = setInterval(() => {
        ticks += 1;
        document.querySelector("#s").textContent = `Loading${".".repeat(ticks % 4)}`;
      }, 150);
      setTimeout(() => {
        clearInterval(spin);
        document.querySelector("#s").textContent = "";
        document.body.insertAdjacentHTML("beforeend", "<h2>Cats video</h2>");
      }, 700);
    });
    const out = await globalThis.__lotusAgent.perform("5", { type: "click", ref: refOf("#b") }, WHO);
    expect(out.navigated).toBe(true);
    expect(out.snapshot.tree).toContain("Cats video");
    expect(out.note).not.toContain("still changing");
    history.replaceState({}, "", start);
  });

  it("gives up waiting on a page that never goes still, and says so", async () => {
    document.body.innerHTML = `<button id="b">Go</button><p id="t">0</p>`;
    let spin;
    document.querySelector("#b").addEventListener("click", () => {
      let n = 0;
      spin = setInterval(() => (document.querySelector("#t").textContent = String((n += 1))), 100);
    });
    const began = performance.now();
    const out = await globalThis.__lotusAgent.perform("6", { type: "click", ref: refOf("#b") }, WHO);
    clearInterval(spin);
    expect(performance.now() - began).toBeLessThan(4000);
    expect(out.note).toContain("still changing");
    expect(out.snapshot).toBeTruthy();
  });

  it("answers within the reply budget on a page still drawing (#380: YouTube took 2.3 s, Lotus waited 1.8)", async () => {
    document.body.innerHTML = `<button id="b">Go</button><p id="t">0</p>`;
    let spin;
    document.querySelector("#b").addEventListener("click", () => {
      let n = 0;
      spin = setInterval(() => (document.querySelector("#t").textContent = String((n += 1))), 100);
    });
    const began = performance.now();
    const out = await globalThis.__lotusAgent.perform("7", { type: "click", ref: refOf("#b") }, WHO, 1000);
    clearInterval(spin);
    expect(performance.now() - began).toBeLessThan(1000);
    expect(out.note).toContain("still changing");
    expect(out.snapshot).toBeTruthy();
  });

  it("reports how long the page has been still, and whether it shows any text", async () => {
    document.body.innerHTML = `<div class="skeleton"></div>`;
    const empty = globalThis.__lotusAgent.check("q", { settle: true });
    expect(empty.content).toBe(false);
    expect(empty.quietMs).toBeGreaterThanOrEqual(0);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(globalThis.__lotusAgent.check("q", {}).quietMs).toBeGreaterThanOrEqual(100);
    document.body.insertAdjacentHTML("beforeend", "<p>Hello</p>");
    await Promise.resolve();
    const drawn = globalThis.__lotusAgent.check("q", { settle: true });
    expect(drawn.content).toBe(true);
    expect(drawn.quietMs).toBeLessThan(100);
  });

  it("waits: says whether a text shows or has gone, whatever its case and spacing", () => {
    document.body.innerHTML = `<p>Saved:   Budi</p><p>Loading</p>`;
    const check = (cond) => globalThis.__lotusAgent.check("w", cond);
    expect(check({})).toMatchObject({ action: "action-result", requestId: "w", ok: true, ready: document.readyState });
    expect(check({ text: "saved: budi" }).found).toBe(true);
    expect(check({ text: "Green" }).found).toBe(false);
    expect(check({ textGone: "Loading" }).gone).toBe(false);
    expect(check({ textGone: "Spinner" }).gone).toBe(true);
  });

  it("hovers: sends the pointer events a mouse would, and a fresh snapshot", async () => {
    document.body.innerHTML = `<button id="m">Products</button>`;
    const seen = [];
    const el = document.querySelector("#m");
    for (const type of ["pointerover", "mouseover", "mouseenter", "mousemove"]) el.addEventListener(type, () => seen.push(type));
    const out = await globalThis.__lotusAgent.perform("h", { type: "hover", ref: refOf("#m") }, WHO);
    expect(out).toMatchObject({ action: "action-result", requestId: "h", ok: true });
    expect(out.snapshot).toBeTruthy();
    expect(seen).toEqual(expect.arrayContaining(["mouseover", "mouseenter", "mousemove"]));
  });

  it("scrolls the page by most of a screen, and says when it could not move", async () => {
    document.body.innerHTML = `<p>long</p>`;
    const page = document.scrollingElement || document.documentElement;
    let top = 0;
    Object.defineProperty(page, "scrollTop", { configurable: true, get: () => top });
    Object.defineProperty(page, "scrollHeight", { configurable: true, get: () => 5000 });
    Object.defineProperty(page, "clientHeight", { configurable: true, get: () => 800 });
    const asked = [];
    page.scrollBy = ({ top: dy }) => {
      asked.push(dy);
      top = Math.max(0, Math.min(4200, top + dy));
    };
    const down = await globalThis.__lotusAgent.perform("s1", { type: "scroll", direction: "down" }, WHO);
    expect(down.ok).toBe(true);
    expect(asked[0]).toBeGreaterThan(0);
    expect(down.note).toMatch(/^Scrolled \d+px down\./);
    top = 0;
    const up = await globalThis.__lotusAgent.perform("s2", { type: "scroll", direction: "up" }, WHO);
    expect(up.note).toMatch(/Did not move: already at the top/);
    delete page.scrollBy;
  });
});
