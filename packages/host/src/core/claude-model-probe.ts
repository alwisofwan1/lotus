import { spawn } from "node:child_process";

import { createLogger } from "./logger.js";

const log = createLogger();

/** One row of Claude's own model list, as its `initialize` control response names it. */
export interface ClaudeModelRow {
  /** What `--model` takes: an alias (`opus`) or a full id (`claude-fable-5-1`). `default` is Claude's own pick. */
  value: string;
  resolvedModel?: string;
  displayName: string;
  /** Absent when the model takes no effort at all (Haiku 4.5). */
  supportedEffortLevels?: string[];
}

/** A probe: Claude's list for one account, or a rejection. Swappable so a test spawns nothing. */
export type ClaudeModelProbe = (env: NodeJS.ProcessEnv) => Promise<ClaudeModelRow[]>;

/**
 * Asks the `claude` CLI itself, the way the desktop's Chat does (`supportedModels()`): one
 * `initialize` control request over stream-json, no message sent, then the process is killed.
 * Measured 2026-11-29: about 4 s, 14 rows for a Max sign-in.
 */
export const probeClaudeModels = (command = "claude", timeoutMs = 30_000): ClaudeModelProbe => (env) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], {
      env,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let buffer = "";
    let done = false;
    const finish = (error: Error | null, rows?: ClaudeModelRow[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(rows ?? []);
    };
    const timer = setTimeout(() => finish(new Error("claude did not answer initialize")), timeoutMs);
    child.on("error", (e) => finish(e));
    child.on("exit", () => finish(new Error("claude exited before answering initialize")));
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        const rows = modelsFromLine(line);
        if (rows) return finish(null, rows);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: "lotus-models", request: { subtype: "initialize" } })}\n`);
  });

/** The rows from an `initialize` success line; null for any other line. */
export function modelsFromLine(line: string): ClaudeModelRow[] | null {
  if (!line.includes("control_response")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const body = (parsed as { response?: { subtype?: string; response?: { models?: unknown } } }).response;
  if (body?.subtype !== "success" || !Array.isArray(body.response?.models)) return null;
  return body.response.models.flatMap((m): ClaudeModelRow[] => {
    const row = m as Record<string, unknown>;
    if (typeof row["value"] !== "string" || typeof row["displayName"] !== "string") return [];
    const efforts = Array.isArray(row["supportedEffortLevels"])
      ? row["supportedEffortLevels"].filter((e): e is string => typeof e === "string")
      : undefined;
    return [{
      value: row["value"],
      displayName: row["displayName"],
      ...(typeof row["resolvedModel"] === "string" ? { resolvedModel: row["resolvedModel"] } : {}),
      ...(efforts && efforts.length > 0 ? { supportedEffortLevels: efforts } : {}),
    }];
  });
}

/** A list and when it was read, epoch seconds. */
export interface ClaudeModelList {
  rows: ClaudeModelRow[];
  asOf: number;
}

/**
 * Claude's list per account, kept for [ttlMs]. [get] never waits: it answers what it has (or
 * undefined) and starts one refresh in the background, so a bootstrap is never held by a CLI
 * start. The first bootstrap after a host start therefore gets the built-in list, the next the real one.
 */
export class ClaudeModelCatalog {
  private readonly lists = new Map<string, ClaudeModelList>();
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(
    private readonly probe: ClaudeModelProbe,
    private readonly baseEnv: NodeJS.ProcessEnv,
    private readonly ttlMs = 6 * 60 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  /** [configDir] undefined: the host's own account. */
  get(configDir: string | undefined): ClaudeModelList | undefined {
    const key = configDir ?? "";
    const have = this.lists.get(key);
    if (!have || this.now() - have.asOf * 1000 > this.ttlMs) this.refresh(key, configDir);
    return have;
  }

  /** Resolves when the refresh started by [get] (if any) has settled. For tests and warm-up. */
  settled(configDir: string | undefined): Promise<void> {
    return this.inFlight.get(configDir ?? "") ?? Promise.resolve();
  }

  private refresh(key: string, configDir: string | undefined): void {
    if (this.inFlight.has(key)) return;
    const env = { ...this.baseEnv, ...(configDir === undefined ? {} : { CLAUDE_CONFIG_DIR: configDir }) };
    const run = this.probe(env)
      .then((rows) => {
        if (rows.length > 0) this.lists.set(key, { rows, asOf: Math.floor(this.now() / 1000) });
      })
      // A failed read keeps the last good list (or none): the built-in one is the fallback.
      .catch((error: unknown) => log.warn("claude_models.probe_failed", { error: String(error) }))
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, run);
  }
}
