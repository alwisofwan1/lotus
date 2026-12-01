import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Where a command came from; the phone groups the list by it. */
export type SlashSource = "project" | "user" | "skill" | "built-in";

export interface SlashCommand {
  /** Without the slash: `review`, `frontend:lint`. */
  name: string;
  description: string;
  /** What the command takes after its name, e.g. `[PR number]`. */
  hint?: string;
  source: SlashSource;
}

/** The two reads this module makes, so tests can name a whole disk. */
export interface CommandDisk {
  /** Entries of a directory, or `[]` when it is missing or unreadable. */
  entries(dir: string): { name: string; dir: boolean }[];
  /** A small text file, or `undefined` when it is missing, unreadable or too big. */
  text(path: string): string | undefined;
}

const MAX_FILE_BYTES = 64 * 1024;
const MAX_COMMANDS = 400;
const MAX_DEPTH = 3;
const MAX_DESCRIPTION = 140;

export const realDisk: CommandDisk = {
  entries(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).map((e) => ({
        name: e.name,
        dir: e.isDirectory() || (e.isSymbolicLink() && isDir(join(dir, e.name))),
      }));
    } catch {
      return [];
    }
  },
  text(path) {
    try {
      if (statSync(path).size > MAX_FILE_BYTES) return undefined;
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  },
};

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Claude Code's own commands, minus the ones that make no sense from a phone (`/exit`,
 * `/login`, terminal setup). Kept by hand: the CLI has no way to list them.
 */
export const CLAUDE_BUILT_INS: readonly SlashCommand[] = [
  ["compact", "Shrink the conversation, keep a summary", "[instructions]"],
  ["clear", "Start a fresh conversation"],
  ["resume", "Pick up an earlier session"],
  ["review", "Review a pull request", "[PR number]"],
  ["context", "Show what fills the context"],
  ["cost", "Tokens and cost so far"],
  ["model", "Switch the model", "[name]"],
  ["init", "Write a CLAUDE.md for this repo"],
  ["memory", "Edit memory files"],
  ["agents", "Manage subagents"],
  ["mcp", "MCP servers and their state"],
  ["permissions", "Allow and deny rules"],
  ["hooks", "Hook configuration"],
  ["status", "Account and session status"],
  ["todos", "The current todo list"],
  ["rewind", "Go back to an earlier point"],
  ["export", "Save the conversation"],
  ["add-dir", "Give the agent another folder", "<path>"],
  ["doctor", "Check the install"],
  ["help", "Every command"],
].map(([name, description, hint]) => ({
  name: name!,
  description: description!,
  ...(hint === undefined ? {} : { hint }),
  source: "built-in" as const,
}));

/**
 * Every slash command a Claude cell in [cwd] can run: the project's, the account's, skills,
 * then built-ins. A name defined twice keeps the first, as Claude lets the project win.
 */
export function claudeCommands(cwd: string | undefined, configDir: string, disk: CommandDisk = realDisk): SlashCommand[] {
  const found: SlashCommand[] = [];
  if (cwd !== undefined) {
    found.push(...commandFiles(join(cwd, ".claude", "commands"), "project", disk));
    found.push(...skills(join(cwd, ".claude", "skills"), disk));
  }
  found.push(...commandFiles(join(configDir, "commands"), "user", disk));
  found.push(...skills(join(configDir, "skills"), disk));
  found.push(...CLAUDE_BUILT_INS);

  const seen = new Set<string>();
  const out: SlashCommand[] = [];
  for (const command of found) {
    if (seen.has(command.name)) continue;
    seen.add(command.name);
    out.push(command);
  }
  return out.slice(0, MAX_COMMANDS);
}

/** `name.md` files; a sub-folder becomes a `folder:` prefix, as Claude names them. */
function commandFiles(root: string, source: SlashSource, disk: CommandDisk, prefix = "", depth = 0): SlashCommand[] {
  if (depth > MAX_DEPTH) return [];
  const out: SlashCommand[] = [];
  for (const entry of sorted(disk.entries(root))) {
    const path = join(root, entry.name);
    if (entry.dir) {
      out.push(...commandFiles(path, source, disk, `${prefix}${entry.name}:`, depth + 1));
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const body = disk.text(path);
    if (body === undefined) continue;
    const meta = frontMatter(body);
    out.push(withHint(`${prefix}${entry.name.slice(0, -3)}`, meta.fields["description"] ?? firstLine(meta.body), meta.fields["argument-hint"], source));
  }
  return out;
}

/** One `SKILL.md` per folder; a skill marked `user-invocable: false` is the model's alone. */
function skills(root: string, disk: CommandDisk): SlashCommand[] {
  const out: SlashCommand[] = [];
  for (const entry of sorted(disk.entries(root))) {
    if (!entry.dir) continue;
    const body = disk.text(join(root, entry.name, "SKILL.md"));
    if (body === undefined) continue;
    const meta = frontMatter(body);
    if (meta.fields["user-invocable"] === "false") continue;
    out.push(withHint(meta.fields["name"] ?? entry.name, meta.fields["description"] ?? firstLine(meta.body), meta.fields["argument-hint"], "skill"));
  }
  return out;
}

function withHint(name: string, description: string, hint: string | undefined, source: SlashSource): SlashCommand {
  return { name, description: clip(description), ...(hint ? { hint } : {}), source };
}

function sorted<T extends { name: string }>(entries: T[]): T[] {
  return entries.filter((e) => !e.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name));
}

/** Flat `key: value` front matter only; that is all a command file uses. */
export function frontMatter(text: string): { fields: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (match === null) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv === null) continue;
    const value = kv[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (value !== "" && value !== "|" && value !== ">") fields[kv[1]!.toLowerCase()] = value;
  }
  return { fields, body: text.slice(match[0].length) };
}

function firstLine(body: string): string {
  for (const line of body.split(/\r?\n/)) {
    const words = line.replace(/^#+\s*/, "").trim();
    if (words !== "") return words;
  }
  return "";
}

function clip(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= MAX_DESCRIPTION ? one : `${one.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`;
}
