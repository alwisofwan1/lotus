import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles/canvas/pane-header.css"), "utf8");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
  expect(match, `missing rule: ${selector}`).not.toBeNull();
  return match![0];
}

describe("pane header runner mark", () => {
  it("masks only a logo mark; a glyph or icon mark keeps its own shape", () => {
    const logo = rule('.codecanvas-shell .pane-header .ph-mark[data-logo="mask"]::before');
    expect(logo).toMatch(/-webkit-mask: var\(--ph-logo\)/);
    expect(logo).toMatch(/background: var\(--ph-mark-fill, var\(--ph-mark\)\)/);
    expect(rule(".codecanvas-shell .pane-header .ph-mark")).not.toMatch(/mask:/);
    // A multi-colour logo (Pi) is painted as itself: no mask, no brand fill.
    expect(rule('.codecanvas-shell .pane-header .ph-mark[data-logo="full"]::before')).not.toMatch(/mask:/);
  });

  it("wears a vendor's hue only for a brand that has one; monochrome brands wear the canvas ink", () => {
    expect(css).toMatch(/\[data-brand="claude"\]\.ph-mark \{ --ph-mark: var\(--ai-claude-primary/);
    // OpenAI/Codex and Cursor are monochrome brands: no rule may give them a hue.
    expect(css).not.toMatch(/\[data-brand="(chatgpt|cursor)"\]\.ph-mark/);
    expect(rule(".codecanvas-shell .pane-header .ph-mark")).toMatch(/--ph-mark: var\(--ph-ink\)/);
  });

  it("never reads the app theme: the header kit has no --ds-* value of its own", () => {
    const withoutBridge = css.replace(/\[data-variant="pane"\] \{[^}]*\}/, "");
    expect(withoutBridge).not.toMatch(/var\(--ds-/);
  });
});
