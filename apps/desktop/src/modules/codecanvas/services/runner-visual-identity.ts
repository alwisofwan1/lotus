import type { AgentRunnerType } from "@/lib/agent-runtime";

export type RunnerVisualMark =
  /** `fullColor`: a multi-colour logo drawn as-is (Pi), not a single-colour mask tinted by brand. */
  | { kind: "logo"; src: string; fullColor?: boolean }
  | { kind: "glyph"; value: string }
  | { kind: "terminal" };

/**
 * The vendor a runner belongs to, for brand colour ONLY.
 *
 * Deliberately not the runner id: `claude`, `ccs` and `csp` are three runners wearing one brand,
 * and a custom Claude-family CLI is a fourth. Colour follows the logo, so it has to key off the
 * thing the logo already collapses them into.
 *
 * `generic` is the honest answer for a custom CLI we know nothing about — it takes the node-type
 * colour instead of borrowing a vendor's.
 */
export type RunnerBrand = "claude" | "chatgpt" | "cursor" | "pi" | "gemini" | "kimi" | "opencode" | "grok" | "generic";

export type RunnerVisualIdentity = {
  label: string;
  accessibleLabel: string;
  mark: RunnerVisualMark;
  brand: RunnerBrand;
};

export type ResolveRunnerVisualIdentityInput = {
  runner: AgentRunnerType;
  customRunner?: {
    id: string;
    name: string;
    claudeFamily: boolean;
  } | null;
  /** A custom runner's launch command, so a known CLI (`pi`, `gemini`, …) gets its logo without a registry entry. */
  command?: string | null;
};

/**
 * Agent CLIs known by their program name. A custom runner launched as `pi …` is Pi whether or not
 * the Runner Registry has an entry for it — the node only stores `custom` plus the command.
 */
const KNOWN_CLIS: Record<string, { label: string; src: string; brand: RunnerBrand; fullColor?: boolean }> = {
  pi: { label: "Pi", src: "/assets/ai-logo/Pi.svg", brand: "pi", fullColor: true },
  gemini: { label: "Gemini", src: "/assets/ai-logo/Gemini.svg", brand: "gemini" },
  kimi: { label: "Kimi", src: "/assets/ai-logo/Kimi.svg", brand: "kimi" },
  opencode: { label: "OpenCode", src: "/assets/ai-logo/Opencode.svg", brand: "opencode" },
  grok: { label: "Grok", src: "/assets/ai-logo/Grok.svg", brand: "grok" },
};

/** `pi --model x` → "pi"; `/usr/local/bin/gemini` → "gemini"; leading `env FOO=1` assignments skipped. */
export function knownCliOf(command: string | null | undefined): string | null {
  if (!command) return null;
  const words = command.trim().split(/\s+/).filter((w) => w !== "env" && !/^[A-Z_][A-Z0-9_]*=/.test(w));
  const program = words[0]?.split("/").pop()?.toLowerCase() ?? "";
  return program in KNOWN_CLIS ? program : null;
}

const BUILT_IN_VISUALS: Record<
  Exclude<AgentRunnerType, "custom">,
  { label: string; accessibleLabel: string; src: string; brand: RunnerBrand }
> = {
  claude: { label: "Claude Code", accessibleLabel: "Claude", src: "/assets/ai-logo/Claude.svg", brand: "claude" },
  ccs: { label: "ccs", accessibleLabel: "Claude", src: "/assets/ai-logo/Claude.svg", brand: "claude" },
  csp: { label: "csp", accessibleLabel: "Claude", src: "/assets/ai-logo/Claude.svg", brand: "claude" },
  codex: { label: "Codex", accessibleLabel: "Codex", src: "/assets/ai-logo/ChatGPT.svg", brand: "chatgpt" },
  cursor: { label: "Cursor Agent", accessibleLabel: "Cursor", src: "/assets/ai-logo/Cursor.svg", brand: "cursor" },
};

export function resolveRunnerVisualIdentity({
  runner,
  customRunner,
  command,
}: ResolveRunnerVisualIdentityInput): RunnerVisualIdentity {
  if (runner === "custom" && customRunner?.claudeFamily) {
    return {
      label: customRunner.name,
      accessibleLabel: customRunner.name,
      mark: { kind: "logo", src: "/assets/ai-logo/Claude.svg" },
      brand: "claude",
    };
  }

  const cli = runner === "custom"
    ? (customRunner?.id === "custom-pi" ? "pi" : knownCliOf(command))
    : null;
  if (cli) {
    const known = KNOWN_CLIS[cli];
    const label = customRunner?.name || known.label;
    return {
      label,
      accessibleLabel: label,
      mark: { kind: "logo", src: known.src, ...(known.fullColor ? { fullColor: true } : {}) },
      brand: known.brand,
    };
  }

  if (runner === "custom") {
    const label = customRunner?.name || "CLI";
    return {
      label,
      accessibleLabel: label,
      mark: { kind: "terminal" },
      brand: "generic",
    };
  }

  const visual = BUILT_IN_VISUALS[runner];
  return {
    label: visual.label,
    accessibleLabel: visual.accessibleLabel,
    mark: { kind: "logo", src: visual.src },
    brand: visual.brand,
  };
}
