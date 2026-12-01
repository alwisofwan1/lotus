import { join } from "node:path";

import type { Git } from "../../core/git.js";
import { parsePorcelain, type ChangeStatus } from "./git-changes.js";
import { frontMatter, realDisk, type CommandDisk } from "./slash-commands.js";

/** One row of the phone's `@` list. A folder's path ends with `/`. */
export interface FileHit {
  path: string;
  dir: boolean;
}

export interface ChangedMark {
  path: string;
  /** `M`, `+`, `D` or `R`, as the Changes view draws them. */
  mark: string;
}

export interface MentionAgent {
  name: string;
  description: string;
}

const MAX_FILES = 50_000;
const MAX_WALK_DEPTH = 12;
const MAX_CHANGED = 20;
const MAX_AGENTS = 100;
const SKIP_DIRS = new Set([".git", "node_modules", ".dart_tool", ".next", "build", "dist", "target", ".venv", "__pycache__"]);
const MARKS: Record<ChangeStatus, string> = { modified: "M", added: "+", untracked: "+", deleted: "D", renamed: "R" };

/** Every file under [cwd], relative and sorted: git's view when it is a repo (ignored files left out), else a capped walk. */
export async function listFiles(git: Git, cwd: string, disk: CommandDisk = realDisk): Promise<string[]> {
  const listed = await git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (listed.code === 0) {
    return [...new Set(listed.stdout.split("\0").filter((p) => p.length > 0))].slice(0, MAX_FILES).sort();
  }
  const out: string[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    for (const entry of disk.entries(dir)) {
      if (out.length >= MAX_FILES) return;
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (!entry.dir) out.push(path);
      else if (depth < MAX_WALK_DEPTH && !SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), path, depth + 1);
    }
  };
  walk(cwd, "", 0);
  return out.sort();
}

/** What the working tree changed, newest status first as git lists it; empty outside a repo. */
export async function listChanged(git: Git, cwd: string): Promise<ChangedMark[]> {
  const status = await git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (status.code !== 0) return [];
  return parsePorcelain(status.stdout).slice(0, MAX_CHANGED).map((e) => ({ path: e.path, mark: MARKS[e.status] }));
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).toLowerCase();

function inOrder(text: string, query: string): boolean {
  let i = 0;
  for (const c of text) if (c === query[i]) i++;
  return i === query.length;
}

/**
 * The best [limit] files for [query]: a name that contains it, then a name with its letters
 * in order, then a folder path that contains it. A query with a slash matches the whole path.
 */
export function searchFiles(all: readonly string[], query: string, limit = 50): FileHit[] {
  const q = query.toLowerCase();
  const tiers: string[][] = [[], [], []];
  for (const path of all) {
    const lower = path.toLowerCase();
    if (q.includes("/")) {
      if (lower.includes(q)) tiers[0]!.push(path);
    } else if (baseName(path).includes(q)) tiers[0]!.push(path);
    else if (inOrder(baseName(path), q)) tiers[1]!.push(path);
    else if (lower.includes(q)) tiers[2]!.push(path);
    if (tiers[0]!.length >= limit) break;
  }
  return tiers.flat().slice(0, limit).map((path) => ({ path, dir: false }));
}

/** One level of [dir] (`""` or `lib/`): sub-folders first, then files, each sorted. */
export function folderEntries(all: readonly string[], dir: string): FileHit[] {
  const folders = new Set<string>();
  const files: string[] = [];
  for (const path of all) {
    if (!path.startsWith(dir)) continue;
    const rest = path.slice(dir.length);
    const slash = rest.indexOf("/");
    if (slash < 0) files.push(path);
    else folders.add(dir + rest.slice(0, slash + 1));
  }
  return [
    ...[...folders].sort().map((path) => ({ path, dir: true })),
    ...files.sort().map((path) => ({ path, dir: false })),
  ];
}

/** File lists per folder, kept for [ttlMs] so a phone typing a query does not run git per key. */
export class FileIndex {
  private readonly lists = new Map<string, { files: string[]; at: number }>();
  private readonly inFlight = new Map<string, Promise<string[]>>();

  constructor(
    private readonly git: Git,
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}

  files(cwd: string): Promise<string[]> {
    const have = this.lists.get(cwd);
    if (have && this.now() - have.at <= this.ttlMs) return Promise.resolve(have.files);
    const running = this.inFlight.get(cwd);
    if (running) return running;
    const run = listFiles(this.git, cwd)
      .then((files) => {
        this.lists.set(cwd, { files, at: this.now() });
        return files;
      })
      .finally(() => this.inFlight.delete(cwd));
    this.inFlight.set(cwd, run);
    return run;
  }
}

/** Claude's subagents (`@agent-name`): the project's `.claude/agents`, then the account's; the first name wins. */
export function claudeAgents(cwd: string | undefined, configDir: string, disk: CommandDisk = realDisk): MentionAgent[] {
  const out: MentionAgent[] = [];
  const seen = new Set<string>();
  const dirs = [...(cwd === undefined ? [] : [join(cwd, ".claude", "agents")]), join(configDir, "agents")];
  for (const dir of dirs) {
    for (const entry of disk.entries(dir)) {
      if (entry.dir || !entry.name.endsWith(".md") || out.length >= MAX_AGENTS) continue;
      const text = disk.text(join(dir, entry.name));
      if (text === undefined) continue;
      const { fields } = frontMatter(text);
      const name = fields["name"] ?? entry.name.slice(0, -3);
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ name, description: fields["description"] ?? "" });
    }
  }
  return out;
}
