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

  it("performs the action and returns a fresh snapshot", () => {
    let clicked = 0;
    document.body.innerHTML = `<button id="s">Save</button>`;
    document.querySelector("#s").addEventListener("click", () => (clicked += 1));
    const out = globalThis.__lotusAgent.perform("2", { type: "click", ref: refOf("#s") }, WHO);
    expect(clicked).toBe(1);
    expect(out).toMatchObject({ action: "action-result", requestId: "2", ok: true });
    expect(out.snapshot).toBeTruthy();
  });
});
