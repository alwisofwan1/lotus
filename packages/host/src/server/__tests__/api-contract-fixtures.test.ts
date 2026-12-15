/** Replays `contract/fixtures/api/*.json`; the desktop's Rust tests replay the same files and scene. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_KEY, startContractBackend } from "./support/contract-backend.js";

interface Fixture {
  request: { method: string; path: string; body?: unknown };
  status: number;
  response: unknown;
}

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../../../../contract/fixtures/api");
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((name) => ({ name, ...(JSON.parse(readFileSync(join(dir, name), "utf8")) as Fixture) }));

/** Same rule as the Rust side: same JSON types, every key `want` names, items shaped like `want[0]`. */
function shapeError(want: unknown, got: unknown, at: string): string | undefined {
  if (Array.isArray(want)) {
    if (!Array.isArray(got)) return `${at}: wanted an array, got ${JSON.stringify(got)}`;
    if (want.length === 0) return undefined;
    for (const [i, item] of got.entries()) {
      const error = shapeError(want[0], item, `${at}[${i}]`);
      if (error) return error;
    }
    return undefined;
  }
  if (want !== null && typeof want === "object") {
    if (got === null || typeof got !== "object" || Array.isArray(got)) return `${at}: wanted an object, got ${JSON.stringify(got)}`;
    for (const [key, value] of Object.entries(want)) {
      if (!(key in got)) return `${at}: no \`${key}\``;
      const error = shapeError(value, (got as Record<string, unknown>)[key], `${at}.${key}`);
      if (error) return error;
    }
    return undefined;
  }
  const kind = (v: unknown) => (v === null ? "null" : typeof v);
  return kind(want) === kind(got) ? undefined : `${at}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
}

describe("the /api fixtures", () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    ({ url, server } = await startContractBackend());
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("reads them all", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(14);
  });

  it.each(fixtures)("$name", async ({ request, status, response }) => {
    const res = await fetch(url + request.path, {
      method: request.method,
      headers: { Authorization: `Bearer ${CONTRACT_KEY}`, "Content-Type": "application/json" },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    const text = await res.text();
    expect(res.status, text).toBe(status);
    expect(shapeError(response, text === "" ? null : JSON.parse(text), "response")).toBeUndefined();
  });
});
