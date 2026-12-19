import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The Pane Header kit owns the status pill and the hairline (mockups/canvas-pane-header.html). */
const css = readFileSync(resolve(process.cwd(), "src/styles/canvas/pane-header.css"), "utf8");

function toneOf(tone: string): string {
  const match = css.match(new RegExp(`\\.ph-status\\[data-tone="${tone}"\\]\\s*\\{[^}]*--ph-tone:\\s*([^;]+);`));
  if (!match) throw new Error(`no --ph-tone rule for data-tone="${tone}"`);
  return match[1].trim();
}

describe("the needs-you status", () => {
  it("has its own colour rather than borrowing another state's", () => {
    const ask = toneOf("needs-you");
    expect(ask).toBe("var(--ph-ask)");
    expect(ask).not.toBe(toneOf("starting"));
    expect(ask).not.toBe(toneOf("error"));
    // Working is the default tone of the pill; needs-you must override it.
    expect(css).toMatch(/\.ph-status \{[^}]*--ph-tone: var\(--canvas-status-running/);
  });

  it("is a violet light enough to stay legible on the video-backed glass themes", () => {
    const value = css.match(/--ph-ask:\s*oklch\(\s*([0-9.]+)\s+[0-9.]+\s+([0-9.]+)\)/);
    expect(value).not.toBeNull();
    expect(Number(value![1])).toBeGreaterThanOrEqual(0.72);
    expect(Number(value![2])).toBeGreaterThan(260); // violet hue, away from amber, red and green
  });

  it("never animates — a spinner over \"answer me\" is the lie being fixed", () => {
    const rules = css.match(/[^}]*data-(?:tone|status)="needs-you"[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).not.toMatch(/animation:\s*(?!none)/);
  });
});
