import type { ServerResponse } from "node:http";

import { onPath } from "../../core/on-path.js";
import type { ListRunnersResponse, RunnerSummary } from "../../types/runners.js";
import type { AgentRunnerRegistry } from "../agent/registry.js";
import type { RouteHandler } from "../router.js";

/** Every registered runner; one whose binary is missing is marked `installed: false`, not dropped. */
export function listRunnersHandler(
  registry: AgentRunnerRegistry,
  installed: (command: string) => boolean = (command) => onPath(command),
): RouteHandler {
  return (_req, res): void => {
    // A ccs account is an account, not an agent: the phone picks it under Claude (`profileId`).
    const items = registry
      .list()
      .filter((id) => !id.startsWith("ccs:"))
      .map((id) => summarise(id))
      .map((runner) => (installed(runner.id) ? runner : { ...runner, installed: false }));
    sendJson(res, 200, { items } satisfies ListRunnersResponse);
  };
}

/** What the operator reads. Native ids only; anything else keeps its id as its name. */
const NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  antigravity: "Antigravity",
};

function summarise(id: string): RunnerSummary {
  return { id, name: NAMES[id] ?? id, claudeFamily: false, custom: false, pinsTuning: false };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
