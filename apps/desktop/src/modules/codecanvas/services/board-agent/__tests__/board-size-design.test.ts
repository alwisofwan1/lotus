import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { BoardConversation } from "../board-agent-store";
import type { BoardJob } from "../board-build";
import { fixAsk } from "../board-compare";
import { designKey } from "../board-compare-store";
import { sizeLines, sizeRows, type SizeLook } from "../board-compare-sizes";
import { parseBoardReply } from "../board-reply";
import { placeBeside, sentPages, sizeAsk, sizeAsked, sizeDrawing, sizeNote, sizeOfPage, sizePages } from "../board-size-design";
import { bringBack, dropDrawing } from "../board-versions";

const page = (id: string, text = "<h1>Hi</h1>", w = 820): Node => ({ id, type: "shape", position: { x: 0, y: 0 }, width: w, height: 1180, data: { shape: "page", text } });
const job: BoardJob = { id: "j", title: "Login form", w: 340, h: 520, agentId: "kai", agentName: "Kai", ask: "", at: 1, pageId: "p", designs: { tablet: { requestId: "r1", pageId: "t" }, desktop: { requestId: "r2" } } };

describe("the page of a job at one more size", () => {
  it("is what stands on the Board, not what the job remembers", () => {
    expect(sizePages(job, [page("p"), page("t")]).map((it) => [it.mode, it.sent])).toEqual([["tablet", false]]);
    expect(sizePages(job, [page("p")])).toEqual([]);
    expect(sentPages(job, [page("t")])).toEqual([]);
    expect(sizeAsked([job], "r2")?.mode).toBe("desktop");
    expect([sizeAsked([job], null), sizeAsked([job], "other"), sizeAsked(undefined, "r1")]).toEqual([null, null, null]);
    expect([sizeOfPage([job], "t")?.mode, sizeOfPage([job], "p")]).toEqual(["tablet", null]);
  });

  it("takes the size that was asked for, and never the place of the first design", () => {
    const answer = (about: string) => parseBoardReply(`\`\`\`page\n${about}\n<h1>Hi</h1>\n\`\`\``, true).drawing;
    expect(sizeDrawing(answer('{"title":"X","w":400,"h":300,"replace":"selection"}'), job, "tablet")).toMatchObject({ title: "Login form, tablet", w: 820, h: 1180, replace: null, shapes: [{ w: 820, h: 1180, text: expect.stringContaining("<h1>Hi</h1>") }] });
    expect(sizeDrawing(answer('{"w":820,"h":1600}'), job, "tablet")?.h).toBe(1600);
    expect(sizeDrawing(parseBoardReply('```edit\n{"replace":"D1"}\n<<<<\na\n====\nb\n>>>>\n```', true).drawing, job, "tablet")).toBeNull();
    expect(sizeDrawing(null, job, "tablet")).toBeNull();
  });

  it("stands beside the first design, past what is there", () => {
    const first = { x: 100, y: 40, w: 340, h: 520 };
    expect(placeBeside(first, { w: 820, h: 1180 }, [first])).toEqual({ x: 520, y: 40 });
    expect(placeBeside(first, { w: 820, h: 1180 }, [first, { x: 900, y: 900, w: 100, h: 100 }, { x: 1500, y: 0, w: 200, h: 90 }])).toEqual({ x: 1780, y: 40 });
    expect(placeBeside(first, { w: 820, h: 1180 }, [first, { x: 520, y: 1300, w: 900, h: 90 }])).toEqual({ x: 520, y: 40 });
  });

  it("can be taken off the Board while a newer drawing stays, and comes back", () => {
    const turns: BoardConversation["turns"] = { a: { ids: ["t"], state: "drawn" }, b: { ids: ["x"], state: "drawn" } };
    const off = dropDrawing(turns, "a", [page("t"), page("x")], [])!;
    expect([off.application.removeIds, off.turns.a.state, off.turns.b.state]).toEqual([["t"], "discarded", "drawn"]);
    expect(bringBack(off.turns, "a", [page("x")], [])?.application.nodes.map((n) => n.id)).toEqual(["t"]);
    expect(dropDrawing(off.turns, "a", [], [])).toBeNull();
  });

  it("makes an answer about another design old", () => {
    const at = (text: string) => designKey(page("p"), [{ mode: "tablet", node: page("t", text), sent: true }]);
    expect(at("a")).not.toBe(at("b"));
    expect(at("a")).not.toBe(designKey(page("p")));
  });
});

describe("what the agents are told", () => {
  it("asks for one whole page, and for another one the second time", () => {
    expect(sizeNote("tablet", false)).toContain('"w":820,"h":1180 and no "replace"');
    expect(sizeNote("tablet", false)).not.toContain("another one");
    expect(sizeNote("desktop", true)).toContain("clearly different layout");
  });

  it("names every design, so the agent keeps the others", () => {
    const ask = sizeAsk({ title: 'My "page"' }, "http://localhost:5173/login", { w: 820, h: 1180, file: "/tmp/t.html" }, [{ w: 340, h: 520, file: "/tmp/p.html" }]);
    expect(ask).toContain("820 x 1180 px. It is this HTML file: /tmp/t.html");
    expect(ask).toContain("- 340 x 520 px: /tmp/p.html");
    // A terminal cuts longer messages.
    expect(ask.length).toBeLessThan(2_300);
  });

  it("sends what differs at the other size as a difference from its own design", () => {
    const seen = { url: "", width: 820, height: 1180, view: 1180, paper: "#fff", busy: false, parts: [] };
    const look: SizeLook = { mode: "tablet", page: { url: "", width: 820, height: 1180, paper: "", misfits: [], places: [] }, pictures: [], design: { page: seen, pictures: [] }, problems: [{ what: "Button height", says: "is 49, should be 52", at: [0, 0, 1, 1], places: [[0, 0, 1, 1]], times: 1 }] };
    const rows = sizeRows({ differences: [], sizes: [look] }, { w: 340, h: 520 });
    expect(rows.map((row) => [row.name, row.own, row.design])).toEqual([["Phone", true, true], ["Tablet", false, true]]);
    expect(sizeLines(rows)).toEqual(["- at 820 x 1180 px: Button height is 49, should be 52"]);
    const ask = fixAsk({ title: "Login form", w: 340, h: 520 }, "/tmp/p.html", "http://localhost:5173/login", [], sizeLines(rows), [{ w: 820, h: 1180, file: "/tmp/t.html" }]);
    expect(ask).toContain("each must match its own:\n- 820 x 1180 px: /tmp/t.html");
    expect(ask).not.toContain("shows that size only");
  });
});
