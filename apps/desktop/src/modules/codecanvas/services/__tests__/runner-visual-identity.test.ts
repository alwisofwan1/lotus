import { describe, expect, it } from "vitest";
import { resolveRunnerVisualIdentity } from "../runner-visual-identity";

describe("resolveRunnerVisualIdentity", () => {
  it("shows a custom Claude-family runner with its registry label and the Claude mark", () => {
    expect(resolveRunnerVisualIdentity({
      runner: "custom",
      customRunner: {
        id: "custom-hss",
        name: "HSS",
        claudeFamily: true,
      },
    })).toEqual({
      label: "HSS",
      accessibleLabel: "HSS",
      mark: {
        kind: "logo",
        src: "/assets/ai-logo/Claude.svg",
      },
      // A custom Claude-family CLI wears the Claude logo, so it wears the Claude colour too —
      // brand follows the mark, not the runner id.
      brand: "claude",
    });
  });

  it("shows the registered Pi runner with the Pi glyph", () => {
    expect(resolveRunnerVisualIdentity({
      runner: "custom",
      customRunner: {
        id: "custom-pi",
        name: "Pi",
        claudeFamily: false,
      },
    })).toEqual({
      label: "Pi",
      accessibleLabel: "Pi",
      // Pi's logo is three colours, so it is drawn as itself rather than as a brand-filled mask.
      mark: { kind: "logo", src: "/assets/ai-logo/Pi.svg", fullColor: true },
      brand: "pi",
    });
  });

  it("knows a CLI by its launch command when the registry has no entry for it", () => {
    expect(resolveRunnerVisualIdentity({ runner: "custom", customRunner: null, command: "pi --model x" }))
      .toMatchObject({ label: "Pi", brand: "pi", mark: { kind: "logo", src: "/assets/ai-logo/Pi.svg" } });
    expect(resolveRunnerVisualIdentity({ runner: "custom", command: "env FOO=1 /opt/bin/gemini" }))
      .toMatchObject({ brand: "gemini" });
    // An unknown program stays a plain CLI, and a built-in runner never looks at the command.
    expect(resolveRunnerVisualIdentity({ runner: "custom", command: "my-agent" }).mark.kind).toBe("terminal");
    expect(resolveRunnerVisualIdentity({ runner: "codex", command: "pi" }).brand).toBe("chatgpt");
  });

  it("shows an unknown custom runner with a terminal CLI mark", () => {
    expect(resolveRunnerVisualIdentity({
      runner: "custom",
      customRunner: {
        id: "custom-local-agent",
        name: "Local Agent",
        claudeFamily: false,
      },
    })).toEqual({
      label: "Local Agent",
      accessibleLabel: "Local Agent",
      mark: { kind: "terminal" },
      brand: "generic",
    });
  });

  // The `brand` column is the point of the fourth argument existing at all: claude/ccs/csp are
  // three runners sharing ONE vendor, which is exactly why colour keys off brand rather than the
  // runner id. Asserting it per row is what stops a new Claude-family runner being given its own
  // colour by accident.
  it.each([
    ["claude", "Claude Code", "Claude", "/assets/ai-logo/Claude.svg", "claude"],
    ["ccs", "ccs", "Claude", "/assets/ai-logo/Claude.svg", "claude"],
    ["csp", "csp", "Claude", "/assets/ai-logo/Claude.svg", "claude"],
    ["codex", "Codex", "Codex", "/assets/ai-logo/ChatGPT.svg", "chatgpt"],
    ["cursor", "Cursor Agent", "Cursor", "/assets/ai-logo/Cursor.svg", "cursor"],
  ] as const)("keeps the %s runner's existing branded identity", (runner, label, accessibleLabel, src, brand) => {
    expect(resolveRunnerVisualIdentity({ runner })).toEqual({
      label,
      accessibleLabel,
      mark: { kind: "logo", src },
      brand,
    });
  });
});
