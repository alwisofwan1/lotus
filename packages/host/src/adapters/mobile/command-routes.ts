import { homedir } from "node:os";
import { join } from "node:path";

import type { Router } from "../../server/router.js";
import type { FleetMember } from "../../types/fleet.js";
import type { Git } from "../../core/git.js";
import type { ResultRouteDeps } from "./result-routes.js";
import { claudeCommands, type SlashCommand } from "./slash-commands.js";
import { CODEX_BUILT_INS } from "./codex-commands.js";
import { claudeAgents, FileIndex, folderEntries, listChanged, searchFiles, type MentionAgent } from "./file-mentions.js";
import { claudeConfigDir, DEFAULT_PROFILE_ID } from "./structured/bridges/claude/profiles.js";
import { query, send } from "./http-util.js";

export interface CommandRouteDeps {
  fleetSnapshot: () => Promise<FleetMember[]>;
  guarded: ResultRouteDeps["guarded"];
  git: Git;
  /** The commands one cell can run; `undefined` when this host knows none for its runner. */
  commandsFor?: (member: FleetMember) => SlashCommand[] | undefined;
  /** The subagents one cell can be pointed at with `@agent-name`; `undefined` for none. */
  agentsFor?: (member: FleetMember) => MentionAgent[] | undefined;
  files?: FileIndex;
}

/**
 * The phone's two pickers: `/commands` for `/`, `/files` for `@`. Both answer for one cell,
 * because what it can run and what it can read depend on its runner and its folder.
 */
export function addCommandRoutes(router: Router, deps: CommandRouteDeps): void {
  const commandsFor = deps.commandsFor ?? defaultCommandsFor;
  const agentsFor = deps.agentsFor ?? defaultAgentsFor;
  const files = deps.files ?? new FileIndex(deps.git);
  const find = async (paneId: string) => (await deps.fleetSnapshot()).find((m) => m.paneId === paneId);

  router.add("GET", "/m/cell/:paneId/commands", deps.guarded(async ({ res, params }) => {
    const paneId = params["paneId"] ?? "";
    const member = await find(paneId);
    if (member === undefined) return send(res, 404, { error: `no pane ${paneId}` });
    const commands = commandsFor(member);
    // Not an error: the phone then lets `/` type a plain slash, as before.
    if (commands === undefined) return send(res, 200, { paneId, runner: member.agentType, commands: [], hostSupports: false });
    send(res, 200, { paneId, runner: member.agentType, commands, hostSupports: true });
  }));

  /** `?q=` searches the whole folder; else `?dir=` (default the top) lists one level, with what changed and the agents. */
  router.add("GET", "/m/cell/:paneId/files", deps.guarded(async ({ req, res, params }) => {
    const paneId = params["paneId"] ?? "";
    const member = await find(paneId);
    if (member === undefined) return send(res, 404, { error: `no pane ${paneId}` });
    const cwd = member.cwd;
    if (!cwd) return send(res, 200, { paneId, hostSupports: false, total: 0, files: [], changed: [], agents: [] });

    const q = (query(req, "q") ?? "").trim();
    const dir = normalDir(query(req, "dir") ?? "");
    const all = await files.files(cwd);
    const agents = agentsFor(member) ?? [];
    if (q.length > 0) {
      const needle = q.toLowerCase().replace(/^agent-/, "");
      return send(res, 200, {
        paneId, hostSupports: true, total: all.length,
        files: searchFiles(all, q),
        changed: [],
        agents: agents.filter((a) => a.name.toLowerCase().includes(needle)),
      });
    }
    const top = dir === "";
    send(res, 200, {
      paneId, hostSupports: true, total: all.length,
      files: folderEntries(all, dir),
      changed: top ? await listChanged(deps.git, cwd) : [],
      agents: top ? agents : [],
    });
  }));
}

/** `lib` and `lib/` both mean the folder; anything climbing out of the cell's folder means the top. */
function normalDir(raw: string): string {
  const trimmed = raw.replace(/^\/+/, "");
  if (trimmed === "" || trimmed.split("/").includes("..")) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function configDirOf(member: FleetMember): string {
  return claudeConfigDir(member.profileId ?? DEFAULT_PROFILE_ID) ?? join(homedir(), ".claude");
}

/** Each runner its own reader; `undefined` for one this host knows none for. */
export function defaultCommandsFor(member: FleetMember): SlashCommand[] | undefined {
  if (member.agentType === "codex") return [...CODEX_BUILT_INS];
  if (member.agentType !== "claude") return undefined;
  return claudeCommands(member.cwd, configDirOf(member));
}

/** Only Claude has `@agent-name`. */
export function defaultAgentsFor(member: FleetMember): MentionAgent[] | undefined {
  if (member.agentType !== "claude") return undefined;
  return claudeAgents(member.cwd, configDirOf(member));
}
