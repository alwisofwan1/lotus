import { describe, expect, it } from "vitest";
import { drawPaneBitmap, panePicture, resolveColor } from "./pane-bitmap";

function pane(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

describe("pane bitmap", () => {
  it("reads a terminal from its rows, top first, without trailing blank rows", () => {
    const el = pane(`<div class="xterm-rows"><div>$ bun run test</div><div>&nbsp;✓ ok</div><div></div><div></div></div>`);
    expect(panePicture(el, "Riku")).toEqual({ label: "Riku", lines: ["$ bun run test", " ✓ ok"] });
  });

  it("reads any other pane from its body text", () => {
    const el = pane(`<div class="canvas-node-body">Rei is online.</div>`);
    expect(panePicture(el, "Rei").lines[0]).toBe("Rei is online.");
  });

  it("caps a long scrollback to what a pane can show", () => {
    const rows = Array.from({ length: 200 }, (_, i) => `<div>line ${i}</div>`).join("");
    expect(panePicture(pane(`<div class="xterm-rows">${rows}</div>`), "x").lines).toHaveLength(60);
  });

  it("falls back when a token does not resolve", () => {
    expect(resolveColor(pane(""), "var(--not-a-token)", "#123456")).toBe("#123456");
  });

  it("sizes the canvas in device pixels and survives a missing 2D context", () => {
    const c = drawPaneBitmap({ label: "a", lines: [] }, { surface: "#000", text: "#fff", tint: "#0f0" }, { width: 100, height: 50, dpr: 2 });
    expect([c.width, c.height]).toEqual([200, 100]);
  });
});
