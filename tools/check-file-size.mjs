#!/usr/bin/env node
/**
 * Keeps code files at 700 lines or fewer, as a ratchet.
 *
 * A new file may hold up to 700 lines. A file that was already longer when the rule began is
 * listed in `tools/file-size-baseline.json` with its length then, and may never grow past that:
 * each change leaves it the same size or shorter, so the big files shrink with ordinary work
 * instead of in one risky split. Test files count like any other.
 *
 *   node tools/check-file-size.mjs           check the tracked files (pre-commit, CI)
 *   node tools/check-file-size.mjs --update  lower the baseline to what the files are now
 *
 * `--update` never raises a number and never adds a file: a baseline only goes down. A file
 * that drops to 700 or fewer leaves the baseline for good. Renaming a listed file means moving
 * its line in the baseline by hand, in the same commit.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LIMIT = 700;
const CODE = /\.(rs|ts|tsx|mjs|dart)$/;
// Written by tools, not by hand: their length says nothing about the code's shape.
const GENERATED = [/\/dist\//, /\.bundle\./, /__fixtures__\//, /\/gen\//, /\.g\.dart$/, /\.freezed\.dart$/, /\.d\.ts$/];

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const baselinePath = join(root, "tools", "file-size-baseline.json");
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));

const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter((path) => CODE.test(path) && !GENERATED.some((pattern) => pattern.test(path)));

const lengthOf = (path) => {
  const text = readFileSync(join(root, path), "utf8");
  if (text.length === 0) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
};

const problems = [];
const lengths = new Map();
for (const path of files) {
  if (!existsSync(join(root, path))) continue; // deleted in the working tree, not yet staged
  const lines = lengthOf(path);
  lengths.set(path, lines);
  const allowed = baseline[path] ?? LIMIT;
  if (lines > allowed) {
    problems.push(
      baseline[path] === undefined
        ? `${path}: ${lines} lines, over the ${LIMIT}-line limit for a file — split it into modules`
        : `${path}: ${lines} lines, grew past its baseline of ${allowed} — move code out before adding more`,
    );
  }
}

if (process.argv.includes("--update")) {
  const next = {};
  for (const [path, allowed] of Object.entries(baseline)) {
    const lines = lengths.get(path);
    if (lines === undefined || lines <= LIMIT) continue; // gone, or within the limit for good
    next[path] = Math.min(allowed, lines);
  }
  writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
  const lowered = Object.keys(baseline).filter((path) => next[path] !== baseline[path]).length;
  console.log(`file-size baseline: ${lowered} entr${lowered === 1 ? "y" : "ies"} lowered or removed, ${Object.keys(next).length} left`);
}

if (problems.length > 0) {
  console.error(`file size check failed (limit ${LIMIT} lines, see tools/check-file-size.mjs):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
