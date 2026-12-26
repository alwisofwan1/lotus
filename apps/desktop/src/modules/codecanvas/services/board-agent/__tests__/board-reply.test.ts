import { describe, expect, it } from "vitest";
import { MAX_BOARD_SHAPES, parseBoardReply } from "../board-reply";

const BLOCK = '```board\n{"title":"Login form","w":300,"h":320,"count":2}\n{"k":"rect","x":0,"y":0,"w":300,"h":320}\n{"k":"text","x":30,"y":30,"text":"Sign in"}\n```';

describe("parseBoardReply", () => {
  it("reads an answer without a drawing as plain words", () => {
    expect(parseBoardReply("A drawer. It keeps the page in view.", true)).toEqual({ say: "A drawer. It keeps the page in view.", drawing: null });
  });

  it("reads the drawing and the line beside it", () => {
    const { say, drawing } = parseBoardReply(`${BLOCK}\n\nReady.`, true);
    expect(say).toBe("Ready.");
    expect(drawing).toMatchObject({ title: "Login form", w: 300, h: 320, count: 2, replace: null, add: false });
    expect(drawing?.shapes).toHaveLength(2);
  });

  it("grows while it is written, and never shows the block as words", () => {
    let most = 0;
    for (let i = 1; i <= BLOCK.length; i++) {
      const { say, drawing } = parseBoardReply(BLOCK.slice(0, i), false);
      expect(say).toBe("");
      expect(drawing?.shapes.length ?? 0).toBeGreaterThanOrEqual(most);
      most = drawing?.shapes.length ?? 0;
    }
    expect(most).toBe(2);
  });

  it("skips a broken line and keeps the rest", () => {
    const text = '```board\n{"title":"X"}\n{"k":"rect","x":0,\n{"k":"rect","x":0,"y":0,"w":10,"h":10},\n```';
    expect(parseBoardReply(text, true).drawing?.shapes).toHaveLength(1);
  });

  it("takes one drawing per reply", () => {
    const { say, drawing } = parseBoardReply(`One.\n${BLOCK}\n${BLOCK}\nTwo.`, true);
    expect(drawing?.shapes).toHaveLength(2);
    expect(say).toBe("One.\n\nTwo.");
  });

  it("stops at the shape limit", () => {
    const lines = Array.from({ length: MAX_BOARD_SHAPES + 20 }, () => '{"k":"rect","x":0,"y":0,"w":10,"h":10}');
    expect(parseBoardReply(["```board", ...lines, "```"].join("\n"), true).drawing?.shapes).toHaveLength(MAX_BOARD_SHAPES);
  });
});
