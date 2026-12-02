// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "..", "preview-find.js"), "utf8");

describe("preview-find", () => {
  beforeAll(() => {
    // jsdom lays nothing out: every element counts as shown, every match as below the top.
    Element.prototype.checkVisibility = function () {
      return !this.closest("[hidden]");
    };
    Element.prototype.scrollIntoView = vi.fn();
    Range.prototype.getBoundingClientRect = () => ({ top: 10, bottom: 20, left: 0, right: 10, width: 10, height: 10 });
    (0, eval)(source);
  });

  beforeEach(() => {
    globalThis.__lotusFind.clear();
    document.body.innerHTML = `
      <h1>Billing settings</h1>
      <p>Open <b>Settings</b> to manage seats. settings!</p>
      <div hidden>settings that are hidden</div>
      <script>var settings = 1;</script>`;
  });

  it("counts every shown match, case-insensitive, and skips hidden text and scripts", () => {
    expect(globalThis.__lotusFind.run("settings", 0)).toEqual({ count: 3, index: 0, capped: false });
  });

  it("moves to the next and previous match, wrapping round", () => {
    const find = globalThis.__lotusFind;
    find.run("settings", 0);
    expect(find.run("settings", 1).index).toBe(1);
    expect(find.run("settings", 1).index).toBe(2);
    expect(find.run("settings", 1).index).toBe(0);
    expect(find.run("settings", -1).index).toBe(2);
  });

  it("searches again when the page changed under the same words", () => {
    const find = globalThis.__lotusFind;
    find.run("settings", 0);
    document.body.innerHTML = "<p>settings</p>";
    expect(find.run("settings", 1)).toEqual({ count: 1, index: 0, capped: false });
  });

  it("answers an empty query with nothing", () => {
    expect(globalThis.__lotusFind.run("  ", 0)).toEqual({ count: 0, index: -1, capped: false });
    expect(globalThis.__lotusFind.run("nowhere", 0)).toEqual({ count: 0, index: -1, capped: false });
  });

  it("is installed once, so a second injection keeps the current match", () => {
    const find = globalThis.__lotusFind;
    find.run("settings", 0);
    find.run("settings", 1);
    (0, eval)(source);
    expect(globalThis.__lotusFind).toBe(find);
    expect(find.run("settings", 1).index).toBe(2);
  });
});
