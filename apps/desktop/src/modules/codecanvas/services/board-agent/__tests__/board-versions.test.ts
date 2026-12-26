import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { applyDrawApplication } from "../../agent-draw/canvas-draw-commit";
import type { BoardConversation } from "../board-agent-store";
import { boardFileProblem, boardIdeas } from "../board-files";
import { bringBack, canUndo, inTheWayOf, recordDrawing, undoDrawing, versionsOf, type BoardSwap } from "../board-versions";

const node = (id: string, x = 0): Node => ({ id, type: "shape", position: { x, y: 0 }, width: 100, height: 60, data: { shape: "rectangle", text: id, frameId: "board" } });
const wire = (source: string, target: string): Edge => ({ id: `${source}-${target}`, source, target });

/** A Board that follows the records, as the canvas does. */
function table(nodes: Node[], edges: Edge[] = []) {
  const board = {
    nodes, edges, turns: {} as BoardConversation["turns"],
    ids: () => board.nodes.map((n) => n.id).sort(),
    draw(turnId: string, created: string[], removed: string[] = [], wires: Edge[] = []) {
      board.turns = recordDrawing({ runner: "claude", threads: {}, turns: board.turns }, turnId, created, removed, board.nodes, board.edges);
      Object.assign(board, applyDrawApplication(board.nodes, board.edges, { nodes: created.map((id) => node(id)), edges: wires, patches: [], removeIds: removed }));
    },
    take(swap: BoardSwap | null) {
      if (!swap) throw new Error("nothing to swap");
      board.turns = swap.turns;
      Object.assign(board, applyDrawApplication(board.nodes, board.edges, swap.application));
    },
    undo: (id: string) => board.take(undoDrawing(board.turns, id, board.nodes, board.edges)),
    back: (id: string) => board.take(bringBack(board.turns, id, board.nodes, board.edges)),
  };
  return board;
}

describe("versions of a drawing", () => {
  it("undo puts back the version before, with what the user changed by hand and its arrows", () => {
    const b = table([node("mine")]);
    b.draw("v1", ["a", "b"], [], [wire("a", "b")]);
    b.nodes = b.nodes.map((n) => (n.id === "a" ? { ...n, position: { x: 999, y: 0 }, selected: true } : n));
    b.draw("v2", ["c"], ["a", "b"]);
    expect(b.ids()).toEqual(["c", "mine"]);
    expect(canUndo(b.turns, "v1")).toBe(false);
    b.undo("v2");
    expect(b.ids()).toEqual(["a", "b", "mine"]);
    expect(b.nodes.find((n) => n.id === "a")).toMatchObject({ position: { x: 999 }, selected: false });
    expect(b.edges.map((e) => e.id)).toEqual(["a-b"]);
    expect(canUndo(b.turns, "v1")).toBe(true);
    b.undo("v1");
    expect(b.ids()).toEqual(["mine"]);
  });

  it("undo of a changed part gives the whole drawing back, without a second copy of the rest", () => {
    const b = table([]);
    b.draw("v1", ["a", "b"], [], [wire("a", "b")]);
    b.draw("v2", ["c"], ["b"]);
    expect(b.turns.v2.ids).toEqual(["a", "c"]);
    b.undo("v2");
    expect(b.ids()).toEqual(["a", "b"]);
    expect(b.edges).toHaveLength(1);
  });

  it("undo gives back the user's own shapes a drawing took the place of; back again takes them", () => {
    const b = table([node("mine"), node("other")]);
    b.draw("v1", ["a"], ["mine"]);
    b.undo("v1");
    expect(b.ids()).toEqual(["mine", "other"]);
    b.back("v1");
    expect(b.ids()).toEqual(["a", "other"]);
    b.undo("v1");
    expect(b.ids()).toEqual(["mine", "other"]);
  });

  it("goes back to any version and forth again, one at a time", () => {
    const b = table([]);
    b.draw("v1", ["a"]);
    b.draw("v2", ["b"], ["a"]);
    b.draw("v3", ["c"], ["b"]);
    b.draw("else", ["z"]);
    expect(versionsOf(b.turns, "v2")).toEqual(["v1", "v2", "v3"]);
    b.back("v1");
    expect(b.ids()).toEqual(["a", "z"]);
    expect(inTheWayOf(b.turns, "v3", b.nodes)).toEqual(["v1"]);
    b.back("v3");
    expect(b.ids()).toEqual(["c", "z"]);
    b.back("v2");
    expect(b.ids()).toEqual(["b", "z"]);
  });

  it("a version made after an undo makes room for the undone one", () => {
    const b = table([]);
    b.draw("v1", ["a"]);
    b.draw("v2", ["b"], ["a"]);
    b.undo("v2");
    b.draw("v3", ["c"], ["a"]);
    b.back("v2");
    expect(b.ids()).toEqual(["b"]);
  });

  it("keeps a limited number on the shelf, the newest", () => {
    const b = table([]);
    b.draw("v0", ["n0"]);
    for (let i = 1; i <= 20; i++) b.draw(`v${i}`, [`n${i}`], [`n${i - 1}`]);
    expect(Object.values(b.turns).filter((t) => t.shelf)).toHaveLength(12);
    expect(bringBack(b.turns, "v0", b.nodes, b.edges)).toBeNull();
    b.back("v19");
    expect(b.ids()).toEqual(["n19"]);
  });

  it("does nothing for a drawing the user deleted", () => {
    const b = table([]);
    b.draw("v1", ["a"]);
    b.nodes = [];
    expect(bringBack(b.turns, "v1", b.nodes, b.edges)).toBeNull();
  });
});

describe("files", () => {
  const file = (name: string, kind: "file" | "image" = "file") => ({ kind, name, path: `/tmp/${name}`, mimeType: null, sizeBytes: 1 });

  it("says before sending what Claude cannot open; Codex takes it", () => {
    expect(boardFileProblem("claude", file("plan.DOC"))).toBe("Claude needs this as PDF");
    expect(boardFileProblem("claude", file("steps.numbers"))).toBe("Claude needs this as CSV");
    for (const name of ["a.pdf", "a.csv", "a.md", "doc", "a.docx", "a.xlsx", "a.pptx"]) expect(boardFileProblem("claude", file(name))).toBeNull();
    expect(boardFileProblem("codex", file("plan.doc"))).toBeNull();
  });

  it("offers asks that fit what is attached", () => {
    expect(boardIdeas([])).toEqual([]);
    expect(boardIdeas([file("a.png", "image")]).map((i) => i.title)).toEqual(["Redraw it"]);
    expect(boardIdeas([file("a.png", "image"), file("a.pdf")])).toHaveLength(3);
  });
});
