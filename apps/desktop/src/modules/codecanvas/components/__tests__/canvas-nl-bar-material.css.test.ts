import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(process.cwd(), "src/styles/canvas/canvas-nl-bar.css"), "utf8");
const index = readFileSync(resolve(process.cwd(), "src/styles/canvas/index.css"), "utf8");

/** Slice out a single (unnested) ruleset by its opening-selector text, up to its closing `}`. Works
 *  for both single-line (`sel { decl; }`) and multi-line rules since none of these are nested. */
function rule(openingSelector: string): string {
  const start = css.indexOf(openingSelector);
  expect(start, `selector not found: ${openingSelector}`).toBeGreaterThanOrEqual(0);
  const end = css.indexOf("}", start);
  expect(end).toBeGreaterThan(start);
  return css.slice(start, end + 1);
}

describe("canvas-nl-bar.css (NL command bar revamp — material + geometry)", () => {
  it("never lets the target chip column shrink under the chip, so typing cannot land on it", () => {
    // An `auto` track shrank to 39px for a 109px "→ Lotus · auto" on a narrow row; the text column gives instead.
    expect(rule('.canvas-nl-input-row[data-target="true"] {')).toMatch(/grid-template-columns:\s*max-content minmax\(0, 1fr\);/);
  });

  it("is imported into the canvas stylesheet bundle, after the base NL bar CSS", () => {
    expect(index).toContain("canvas-nl-bar.css");
    expect(index.indexOf("agent-node-persona-nl.css")).toBeLessThan(index.indexOf("canvas-nl-bar.css"));
  });

  it("animates the words cascade with transform + opacity only, never filter", () => {
    // A filter repaint on persistent chrome is the exact cost class canvas-surface-performance
    // .css.test.ts already bans; the per-word stagger has to carry the effect without it.
    const word = rule(".canvas-nl-hint-word {");
    expect(word).toMatch(/transition:\s*transform[\s\S]*opacity/);
    expect(word).not.toMatch(/\bfilter\s*:/);
    const out = rule('.canvas-nl-hint-line[data-phase="out"] .canvas-nl-hint-word');
    const inn = rule('.canvas-nl-hint-line[data-phase="in"]  .canvas-nl-hint-word');
    const hold = rule('.canvas-nl-hint-line[data-phase="hold"] .canvas-nl-hint-word');
    for (const block of [word, out, inn, hold]) {
      expect(block).not.toMatch(/\bfilter\s*:/);
    }
  });

  // REMOVED with the element: there used to be a test here pinning that .canvas-nl-keys collapsed by
  // max-width rather than opacity (an opacity-0 flex child still reserves its track, which once starved
  // the hint line down to 100px). The keyboard-hint chip was removed as clutter, so the assertion has no
  // subject left. The lesson survives in PLAN.md §3.0 for whoever adds the next flex child here.

  it("collapses everything to a plain opacity fade under prefers-reduced-motion, no stagger", () => {
    const blocks = css.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g) ?? [];
    expect(blocks.length).toBeGreaterThanOrEqual(2); // one for the hint cascade, one for the width tween

    const hintBlock = blocks.find((b) => b.includes(".canvas-nl-hint-word")) ?? "";
    expect(hintBlock).not.toBe("");
    expect(hintBlock).toMatch(/transition-delay:\s*0s\s*!important/);
    expect(hintBlock).toMatch(/transform:\s*none\s*!important/);

    // A width tween is a moving box — precisely what this query asks us not to do.
    const widthBlock = blocks.find((b) => /\.canvas-nl-bar \{ transition: none/.test(b)) ?? "";
    expect(widthBlock).not.toBe("");
    expect(widthBlock).toMatch(/transition: none/);
  });
});

/**
 * Focus choreography guards. The growth had no transition at all — measured in a real browser as
 * rest 560 → 620 on frame 0, while its contents eased in behind it. See PLAN.md §9.
 */
describe("canvas-nl-bar.css — focus choreography", () => {
  it("animates the bar's width instead of snapping it", () => {
    // Without this the container jumps its full 60px in one frame while its contents glide — the
    // exact mismatch that read as "not smooth".
    const barRule = rule(".canvas-nl-bar {\n  --canvas-nl-ease-geometry");
    expect(barRule).toMatch(/transition:\s*width\s+\d+ms/);
  });

  it("uses a spread-out curve for geometry, not the canvas expo-out", () => {
    // --canvas-ease-out is cubic-bezier(0.16, 1, 0.3, 1): measured, it covered 83% of this tween in
    // the first 60ms of 260ms, so the box still arrived like a snap with a slow tail. Expo-out is for
    // colour and opacity, where there is no travel to perceive.
    const barRule = rule(".canvas-nl-bar {\n  --canvas-nl-ease-geometry");
    expect(barRule).toContain("--canvas-nl-ease-geometry");
    expect(barRule).not.toMatch(/transition:\s*width[^;]*--canvas-ease-out/);
  });

  it("gives focus a visible accent signal, not a 6% ink nudge", () => {
    const focused = rule(".canvas-nl-bar .canvas-nl-input-row:focus-within {");
    expect(focused).toMatch(/border-color:[^;]*--canvas-accent/);
    expect(focused).toMatch(/box-shadow:[\s\S]*0 0 0 3px[^;]*--canvas-accent/);
  });

  it("dims the prompt on focus without bleeding a ghost behind typed text", () => {
    // The guard matters: `.canvas-nl-input-row:focus-within .canvas-nl-hint` (0,3,0) outranks
    // `.canvas-nl-hint[data-empty="false"] { opacity: 0 }` (0,2,0), so an unguarded rule would leave a
    // 0.72-opacity line sitting behind whatever the user typed.
    expect(css).toContain('.canvas-nl-input-row:focus-within .canvas-nl-hint[data-empty="true"]');
    expect(css).not.toMatch(/\.canvas-nl-input-row:focus-within \.canvas-nl-hint \{/);
  });

  it("drops the width tween under prefers-reduced-motion", () => {
    // A width tween is a moving box, which is what reduced-motion asks us not to do. The colour/shadow
    // fade may stay — it carries no motion.
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.canvas-nl-bar \{ transition: none/);
  });
});

describe("canvas-nl-bar.css — one layout", () => {
  it("has no docked or bottom-strip variant left: the Top Bar owns navigation", () => {
    expect(css).not.toContain("[data-docked]");
    expect(css).not.toContain("data-rest");
    expect(css).not.toContain(".canvas-nl-veil");
  });

  it("no longer ships the keyboard-hint chip", () => {
    // Removed as clutter: it ate width the prompt wanted, and Settings → Hotkeys is where someone
    // actually goes looking for a shortcut. Guard against it creeping back into the CSS.
    expect(css).not.toMatch(/\.canvas-nl-keys\s*\{/);
    expect(css).not.toMatch(/\.canvas-nl-kbd\s*\{/);
  });
});
