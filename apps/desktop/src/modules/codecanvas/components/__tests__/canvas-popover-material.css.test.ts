import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const theme = readFileSync(resolve(process.cwd(), "src/styles/canvas/theme.css"), "utf8");
const rule = theme.match(/\.codecanvas-shell :is\(\.canvas-project-dropdown, \.canvas-space-add[^{]*\{[^}]*\}/)?.[0] ?? "";

describe("canvas popover material (mockups/canvas-popover-material.html)", () => {
  it("gives every canvas popover the one --cc-pop-* sheet", () => {
    for (const popover of [".canvas-space-add", ".canvas-frame-tab-menu", ".canvas-frame-menu", ".canvas-space-pop"]) {
      expect(rule).toContain(popover);
    }
    expect(rule).toMatch(/background: var\(--cc-pop-bg\)/);
    expect(rule).toMatch(/border-radius: 16px/);
  });

  it("writes the -webkit- blur first, so the build keeps the unprefixed one", () => {
    // Prefixed AFTER unprefixed: the CSS build dropped the unprefixed line, and Chromium drew no blur.
    expect(rule).toMatch(/-webkit-backdrop-filter: var\(--cc-pop-filter\);\s*backdrop-filter: var\(--cc-pop-filter\);/);
  });

  it("uses a mid-grey veil on dark themes and warm paper on light ones", () => {
    expect(theme).toMatch(/--cc-pop-bg: rgb\(92 92 92 \/ 0\.44\)/);
    expect(theme).toMatch(/\[data-canvas-mode="light"\] \{\s*--cc-pop-bg: rgb\(250 248 244 \/ 0\.58\)/);
  });
});
