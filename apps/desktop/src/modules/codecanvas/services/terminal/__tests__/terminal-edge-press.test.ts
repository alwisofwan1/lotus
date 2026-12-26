import { describe, expect, it } from "vitest";
import { isTerminalEdgePress } from "../terminal-edge-press";

function press(html: string, selector: string, button = 0) {
  const root = document.createElement("div");
  root.innerHTML = html;
  return isTerminalEdgePress({ button, target: root.querySelector(selector) });
}

describe("isTerminalEdgePress", () => {
  it("is true on the empty edge, for the primary button only", () => {
    expect(press('<div class="edge"></div>', ".edge")).toBe(true);
    expect(press('<div class="edge"></div>', ".edge", 2)).toBe(false);
  });

  it.each([
    ["the xterm", '<div class="xterm"><i></i></div>'],
    ["a button", "<button><i></i></button>"],
    ["an overlay", '<div role="status"><i></i></div>'],
    ["the Resume card, whose text can be selected", '<div class="canvas-dormant-card"><i></i></div>'],
  ])("leaves %s its own press", (_name, html) => {
    expect(press(html, "i")).toBe(false);
  });
});
