import { APPROVAL_PROMPT_TOOL } from "./approval-script.js";
import type { ClaudeSessionOptions } from "./session.js";

/**
 * Flags for a headless Claude cell. `--include-partial-messages` streams text (the whole
 * `assistant` message still settles it); `--verbose` is required with `--print` + `stream-json`.
 */
export function buildArgs(opts: ClaudeSessionOptions, mcpConfig?: string, gateSettings?: string): string[] {
  return [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--replay-user-messages",
    "--verbose",
    ...(opts.permissionMode === undefined ? [] : ["--permission-mode", opts.permissionMode]),
    ...(opts.model === undefined ? [] : ["--model", opts.model]),
    ...(opts.effort === undefined ? [] : ["--effort", opts.effort]),
    ...(opts.resumeSessionId === undefined ? [] : ["--resume", opts.resumeSessionId]),
    ...(opts.readableDir === undefined ? [] : ["--allowedTools", `Read(/${opts.readableDir.replace(/\/+$/, "")}/**)`]),
    // The approval route. Without it the runner still runs, and `--permission-mode` alone
    // decides — which means anything that would have asked is refused instead.
    ...(mcpConfig === undefined
      ? []
      : ["--permission-prompt-tool", APPROVAL_PROMPT_TOOL, "--mcp-config", mcpConfig]),
    // LotusBot's gate hook (#395).
    ...(gateSettings === undefined ? [] : ["--settings", gateSettings]),
  ];
}
