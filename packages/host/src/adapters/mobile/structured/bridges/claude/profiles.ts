import { homedir } from "node:os";

import { accountPaths, claudeAccountsIn, identityOf } from "../../../../../core/accounts/index.js";

/**
 * Accounts a cell can run under (`CLAUDE_CONFIG_DIR` dirs), a view over `core/accounts` so the
 * picker and `/v1/usage` agree. Selection, not pooling: a wrong profile reads as an expired
 * session (OAuth is keyed per config dir). Discovery opens no credential.
 */
export interface ClaudeProfile {
  /** What a spawn names. `default` is the CLI's own `~/.claude`. */
  id: string;
  /** What the operator reads; the same as `id`. */
  label: string;
  /** What `CLAUDE_CONFIG_DIR` is set to for a cell on this profile. */
  configDir: string;
  /** Whether the dir holds a Claude login; read from the state file, no credential opened. */
  signedIn: boolean;
}

export const DEFAULT_PROFILE_ID = "default";

export interface ProfileLookupOptions {
  home?: string;
  /** Lotus state dir (`accounts/claude/*`); defaults to the host's own. */
  stateDir?: string;
  /** Extra config dirs, as `CLAUDE_CONFIG_DIR` would name them; defaults to the host's own env. */
  envDirs?: string[];
}

/** Every profile a cell may be started under, `default` first and the rest by id (a stable picker order). */
export function claudeProfiles(opts: ProfileLookupOptions = {}): ClaudeProfile[] {
  // An explicit home is a test (or a tool) naming a whole machine: the real env must not leak in.
  const paths = accountPaths(opts.home === undefined ? process.env : {}, opts.home ?? homedir());
  return claudeAccountsIn(paths.home, opts.stateDir ?? paths.stateDir, opts.envDirs ?? paths.claudeEnvDirs)
    .map((a) => ({ id: a.id, label: a.id, configDir: a.dir, signedIn: identityOf(a) !== null }));
}

/** The config dir for one profile id, or `undefined` when this machine has no such profile. */
export function claudeConfigDir(
  profileId: string,
  opts: ProfileLookupOptions = {},
): string | undefined {
  return claudeProfiles(opts).find((p) => p.id === profileId)?.configDir;
}

/** The dir to read a profile's model list under; `default` runs as the CLI itself, with no `CLAUDE_CONFIG_DIR`. */
export function modelProbeConfigDir(profileId: string, opts: ProfileLookupOptions = {}): string | undefined {
  return profileId === DEFAULT_PROFILE_ID ? undefined : claudeConfigDir(profileId, opts);
}
