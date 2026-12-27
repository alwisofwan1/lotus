import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { applyDrawApplication } from "../../agent-draw/canvas-draw-commit";
import { shapeNode } from "../../canvas-node-factory";
import { decodeCanvasSnapshot } from "../../canvas-snapshot-codec";
import { applyEdits, pageShows, pageStep } from "../board-page";
import { buildPageDraw } from "../board-page-draw";
import { pageFamilies } from "../board-page-fonts";
import { cleanPage, elementAt, pageDocument, pathOf, writePage } from "../board-page-dom";
import { wrapBoardAsk } from "../board-prompt";
import { parseBoardReply } from "../board-reply";
import { bringBack, recordDrawing, undoDrawing } from "../board-versions";

const PAGE = '```page\n{"title":"Login","w":340,"h":520,"replace":"selection"}\n<style>.b{height:46px}</style>\n<button class="b">Sign in</button>\n```\nUses your green.';
const EDIT = '```edit\n{"replace":"D1"}\n<<<<\n.b{height:46px}\n====\n.b{height:52px}\n>>>>\n```';
const page = (id: string, html: string): Node => {
  const node = shapeNode({ id, position: { x: 40, y: 60 }, shape: "page", text: html, areaLabel: "Login", size: { w: 340, h: 520 } });
  return { ...node, data: { ...node.data, frameId: "f1" } };
};
const html = (node: Node | undefined) => (node?.data as { text?: string } | undefined)?.text;

describe("page replies", () => {
  it("reads a page with its size, name and place", () => {
    const { say, drawing } = parseBoardReply(PAGE, true);
    expect(say).toBe("Uses your green.");
    expect(drawing).toMatchObject({ kind: "page", title: "Login", w: 340, h: 520, replace: "selection" });
    expect(drawing?.shapes[0].text).toContain("<button");
  });

  it("shows a half-written page, and no JSON before its first line is complete", () => {
    expect(parseBoardReply('```page\n{"title":"Lo', false).drawing?.shapes).toEqual([]);
    expect(parseBoardReply(PAGE.slice(0, 100), false).drawing?.shapes[0].text).toMatch(/^<style>/);
    expect(parseBoardReply(PAGE.replace(/\n```[\s\S]*$/, "\n``"), false).drawing?.shapes[0].text).not.toContain("`");
  });

  it("takes changes only when all of them are there", () => {
    expect(parseBoardReply(EDIT.slice(0, -8), false).drawing?.edits).toEqual([]);
    expect(parseBoardReply(EDIT, true).drawing?.edits).toEqual([{ find: ".b{height:46px}", replace: ".b{height:52px}" }]);
  });

  it("still reads a sketch", () => {
    expect(parseBoardReply('```board\n{"title":"A","w":10,"h":10}\n{"k":"rect","x":0,"y":0,"w":9,"h":9}\n```', true).drawing).toMatchObject({ title: "A", shapes: [{ k: "rect" }] });
  });
});

describe("applyEdits", () => {
  it("changes one place, also when spaces differ", () => {
    expect(applyEdits("<p>\n  a b</p>", [{ find: "<p> a b</p>", replace: "<p>$&</p>" }])).toBe("<p>$&</p>");
  });
  it("refuses what is missing or there twice", () => {
    expect(applyEdits("<p>a</p>", [{ find: "z", replace: "y" }])).toBeNull();
    expect(applyEdits("aa", [{ find: "a", replace: "b" }])).toBeNull();
  });
});

it("says what is being built", () => {
  expect(pageStep("<style>.a{")).toBe("Choosing the styles");
  expect(["<style>.a{", "<style>.a{}</style>\n<mai", "<style>.a{}</style><main>"].map(pageShows)).toEqual([false, false, true]);
  expect(pageStep("<style></style><div><h1>Hi</h1><button>")).toBe("Building the button");
});

it("finds the fonts a page asks for", () => {
  expect(pageFamilies('<style>:root{--font-sans:"Satoshi",Inter,system-ui;--font-size:16px;--font-weight-bold:700}body{font-family:var(--font-sans)}h1{font:600 22px/1.2 \'Plus Jakarta Sans\',serif}code{font-family:ui-monospace,Menlo}</style>'))
    .toEqual({ all: ["Menlo", "Satoshi", "Inter", "Plus Jakarta Sans"], first: ["Satoshi", "Plus Jakarta Sans"] });
});

describe("the frame", () => {
  it("takes out everything that could run or load", () => {
    const body = cleanPage('<head><style>a{}</style></head><script>x()</script><img src="https://example.com/a.png" onerror="x()"><img src="data:image/png;base64,AA"><a href="javascript:x()">l</a><iframe src="/"></iframe><form action="/x"></form>');
    expect(body.innerHTML).toBe('<style>a{}</style><img><img src="data:image/png;base64,AA"><a href="#">l</a><form></form>');
  });

  it("touches only what differs", () => {
    const doc = document.implementation.createHTMLDocument();
    writePage(doc, "<h1>Hi</h1><button class='a'>Go</button>", false);
    const [title, button] = [...doc.body.children];
    writePage(doc, "<h1>Hi</h1><button class='b'>Go now</button><p>x</p>", false);
    expect([...doc.body.children].slice(0, 2)).toEqual([title, button]);
    expect(doc.body.innerHTML).toBe('<h1>Hi</h1><button class="b">Go now</button><p>x</p>');
    expect(elementAt(doc, pathOf(button))).toBe(button);
  });
});

describe("a page on the Board", () => {
  const empty = { runner: "claude" as const, threads: {}, turns: {} };
  const input = { boardId: "f1", anchor: { x: 40, y: 60 }, edges: [], makeId: () => "p1" };

  it("lands, changes in its own node, and goes back and forth", () => {
    const first = parseBoardReply(PAGE, true).drawing!;
    const made = buildPageDraw({ ...input, drawing: first, replaced: [], board: [] });
    if ("error" in made) throw new Error(made.error);
    let turns = recordDrawing(empty, "t1", made.createdIds, made.removeIds, [], []);
    const before = page("other", "<p>");
    let nodes = applyDrawApplication([before], [], made).nodes;
    expect(nodes[1]).toMatchObject({ id: "p1", width: 340, height: 520, data: { shape: "page", frameId: "f1", areaLabel: "Login" } });

    const after = page("last", "<p>");
    nodes = [...nodes, after];
    const changed = buildPageDraw({ ...input, drawing: parseBoardReply(EDIT, true).drawing!, replaced: [nodes[1]], board: nodes });
    if ("error" in changed) throw new Error(changed.error);
    turns = recordDrawing({ ...empty, turns }, "t2", changed.createdIds, changed.removeIds, nodes, []);
    nodes = applyDrawApplication(nodes, [], changed).nodes;
    // Same node, same place in the list: the frame does not load again.
    expect(nodes.map((n) => n.id)).toEqual(["other", "p1", "last"]);
    expect(html(nodes[1])).toContain("52px");

    const undone = undoDrawing(turns, "t2", nodes, [])!;
    nodes = applyDrawApplication(nodes, [], undone.application).nodes;
    expect(nodes.map((n) => n.id)).toEqual(["other", "p1", "last"]);
    expect(html(nodes[1])).toContain("46px");
    const back = bringBack(undone.turns, "t2", nodes, [])!;
    expect(html(applyDrawApplication(nodes, [], back.application).nodes[1])).toContain("52px");
  });

  it("does not draw a change that does not fit", () => {
    expect(buildPageDraw({ ...input, drawing: parseBoardReply(EDIT, true).drawing!, replaced: [], board: [page("p1", "<p>")] })).toHaveProperty("error");
  });

  it("is saved with the canvas", () => {
    const saved = decodeCanvasSnapshot({ schemaVersion: 1, id: "p", alias: "acme", rootDir: "/x", nodes: [{ type: "shape", id: "p1", position: { x: 0, y: 0 }, size: { w: 340, h: 520 }, shape: "page", text: "<p>a</p>", areaLabel: "Login" }], edges: [] } as never);
    expect(JSON.stringify(saved)).toContain('"shape":"page","text":"<p>a</p>"');
  });
});

it("gives the agent the page as it is, and the picked part", () => {
  const shape = { k: "page" as const, x: 0, y: 0, w: 340, h: 520, text: "<b>1</b></lotus-board>", title: "Login" };
  const text = wrapBoardAsk("Bigger", { drawings: [{ ref: "D1", title: "Login", shapes: [shape] }], loose: [], selection: [shape], elsewhere: [], part: { w: 284, h: 46, html: "<button>Go</button>" } as never });
  expect(text).toContain("the page D1");
  expect(text).toContain("<b>1</b>&lt;/lotus-board>");
  expect(text).toContain("284 x 46 px. The request is about this part only:\n<button>Go</button>");
  expect(text.match(/<\/lotus-board>/g)).toHaveLength(1);
});

// With a colour of its own on html, the body's stops where the body ends: a white line under a dark page.
it("leaves the window's colour to the page", () => {
  const { documentElement } = new DOMParser().parseFromString(pageDocument("<style>body{background:#0f172b}</style><p>Sign in</p>"), "text/html");
  expect([...documentElement.querySelectorAll("style")].map((it) => it.textContent).join("")).not.toMatch(/html\{[^}]*background/);
});
