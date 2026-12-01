import { homedir } from "node:os";
import { join } from "node:path";

import type { Router } from "../../server/router.js";
import type { FleetMember } from "../../types/fleet.js";
import type { ResultRouteDeps } from "./result-routes.js";
import { claudeCommands, type SlashCommand } from "./slash-commands.js";
import { claudeConfigDir, DEFAULT_PROFILE_ID } from "./structured/bridges/claude/profiles.js";
import { send } from "./http-util.js";

export interface CommandRouteDeps {
  fleetSnapshot: () => Promise<FleetMember[]>;
  guarded: ResultRouteDeps["guarded"];
  /** The commands one cell can run; `undefined` when this host knows none for its runner. */
  commandsFor?: (member: FleetMember) => SlashCommand[] | undefined;
}

/** `/m/cell/:paneId/commands`: the slash commands the phone's `/` picker offers for one cell. */
export function addCommandRoutes(router: Router, deps: CommandRouteDeps): void {
  const commandsFor = deps.commandsFor ?? defaultCommandsFor;

  router.add("GET", "/m/cell/:paneId/commands", deps.guarded(async ({ res, params }) => {
    const paneId = params["paneId"] ?? "";
    const member = (await deps.fleetSnapshot()).find((m) => m.paneId === paneId);
    if (member === undefined) return send(res, 404, { error: `no pane ${paneId}` });
    const commands = commandsFor(member);
    // Not an error: the phone then lets `/` type a plain slash, as before.
    if (commands === undefined) return send(res, 200, { paneId, runner: member.agentType, commands: [], hostSupports: false });
    send(res, 200, { paneId, runner: member.agentType, commands, hostSupports: true });
  }));
}

/** Claude only for now; each other runner gets its own reader here. */
export function defaultCommandsFor(member: FleetMember): SlashCommand[] | undefined {
  if (member.agentType !== "claude") return undefined;
  const configDir = claudeConfigDir(member.profileId ?? DEFAULT_PROFILE_ID) ?? join(homedir(), ".claude");
  return claudeCommands(member.cwd, configDir);
}
