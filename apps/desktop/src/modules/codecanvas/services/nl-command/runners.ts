import { str } from "./args";
import type { AgentRunnerType } from "@/lib/agent-runtime";

/** Runners spawnable from natural language. `custom` is excluded — it needs an explicit command.
 * Profile wrappers such as CCS/CSP are intentionally not native NL runners; expose them as explicit
 * custom runner commands instead so generic "cloud agent" cannot drift into a profile wrapper. */
export const NL_RUNNERS = ["claude", "codex", "cursor"] as const;
export const NL_RUNNER_SET = new Set<string>(NL_RUNNERS);

/**
 * Per-command circuit breaker shared by typed, fast-path, and Live Voice spawning. This is not a
 * canvas-wide agent limit: a human can launch further batches. Fifty matches the unattended MCP
 * session budget while preventing one transcription/model error from starting hundreds of CLIs.
 */
export const MAX_NL_SPAWN_COUNT = 50;

/**
 * Normalize the optional count emitted by structured NL/realtime tools. Accept digit strings from
 * free-form CLI fallbacks, but reject fractional, zero, negative, or oversized batches explicitly so
 * a malformed count can never degrade into a surprising single spawn.
 */
export function parseNlSpawnCount(value: unknown): number | { error: string } {
  if (value === undefined || value === null) return 1;
  const count = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_NL_SPAWN_COUNT) {
    return { error: `I can open 1–${MAX_NL_SPAWN_COUNT} agents at a time.` };
  }
  return count;
}

/**
 * Coerce a free-text runner token to a native runner, or carry it as `runner:"custom"` +
 * `runnerLabel: <token>`; `spawn_agent.resolve` later maps the label to a native runner by alias or
 * fuzzy match, falling back to claude.
 */
export function asRunnerOrCustom(value: unknown): { runner: AgentRunnerType; runnerLabel?: string } {
  const raw = str(value)?.trim();
  const v = raw?.toLowerCase();
  if (v && NL_RUNNER_SET.has(v)) return { runner: v as AgentRunnerType };
  if (raw) return { runner: "custom", runnerLabel: raw };
  return { runner: "claude" };
}

const RUNNER_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",

  custom: "Agent",
};
/** Human label for a runner used in spoken/visible feedback (e.g. "codex" → "Codex"). */
export function runnerLabel(runner: string): string {
  return RUNNER_LABELS[runner] ?? (runner.charAt(0).toUpperCase() + runner.slice(1));
}
