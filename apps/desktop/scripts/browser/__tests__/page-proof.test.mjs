// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = ["design-describe.js", "page-proof.js"].map((name) => readFileSync(join(here, "..", name), "utf8")).join("\n");
const read = (marks = []) => JSON.parse(globalThis.__lotusProof.read(marks));

beforeAll(() => (0, eval)(source));
beforeEach(() => {
  delete globalThis.__lotusDesign;
  document.body.innerHTML = `<h1 id="t">One  price</h1><p style="display:none">hidden</p><script>1</script><input value="hunter2" placeholder="Code"><div class="row"><b>a</b></div>`;
});

describe("reading a page", () => {
  it("tells the elements drawn, their words and the notes on them, never a typed value", () => {
    const page = read([["#t"], ["div[", ".row"]]);
    expect(page.root.c.map((n) => [n.t, n.x, n.m])).toEqual([["h1", "One price", [0]], ["input", "Code", undefined], ["div", "", [1]]]);
    expect(page.root.c[0].i).toBe("t");
    expect(page.styles[page.root.s]).toHaveLength(globalThis.__lotusProof.STYLES.length);
    expect(JSON.stringify(page)).not.toContain("hunter2");
    globalThis.__lotusProof.done();
  });

  it("tells the window's height and the colour under the page", () => {
    expect(read()).toMatchObject({ view: innerHeight, paper: "" });
    document.body.style.backgroundColor = "rgb(1, 2, 3)";
    expect(read().paper).toBe("rgb(1, 2, 3)");
    document.documentElement.style.backgroundColor = "rgb(4, 5, 6)";
    expect(read().paper).toBe("rgb(4, 5, 6)");
    document.body.style.backgroundColor = document.documentElement.style.backgroundColor = "";
    globalThis.__lotusProof.done();
  });

  it("takes what Lotus drew and tried out off the page until the picture is taken", () => {
    const run = vi.fn();
    globalThis.__lotusDesign = { run };
    const cursor = document.createElement("i");
    cursor.__lotusOwn = true;
    document.body.append(cursor);
    expect(JSON.stringify(read())).not.toContain('"t":"i"');
    expect(run).toHaveBeenLastCalledWith({ do: "original", on: true, all: true });
    expect(cursor.style.visibility).toBe("hidden");
    globalThis.__lotusProof.done();
    expect(run).toHaveBeenLastCalledWith({ do: "original", on: false, all: true });
    expect(cursor.style.visibility).toBe("");
  });
});
