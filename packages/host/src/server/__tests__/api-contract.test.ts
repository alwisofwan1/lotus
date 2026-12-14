/** `contract/api-routes.json`: one /api list for both backends; the desktop's Rust tests read it too. */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRouter } from "../app.js";
import { makeTestTaskStore } from "./task-store-fixture.js";
import { PtyManager } from "../pty/manager.js";
import { AgentRunnerRegistry } from "../agent/registry.js";
import { ProjectRegistry } from "../projects/registry.js";
import { NotificationBus } from "../notifications/bus.js";
import { MAX_TAIL_BYTES } from "../routes/fleet.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../../../..");

interface ContractRoute {
  method: string;
  path: string;
  desktop: boolean;
  standalone: boolean;
}

const contract = JSON.parse(readFileSync(join(repo, "contract/api-routes.json"), "utf8")) as {
  scrollbackMaxBytes: number;
  routes: ContractRoute[];
};

/** `:id` and `:paneId` name the same slot. */
const shape = (path: string) => path.replace(/:[A-Za-z_]+/g, ":_");
const key = (method: string, path: string) => `${method} ${shape(path)}`;

function servedHere(): string[] {
  const router = buildRouter({
    ptyManager: new PtyManager(() => {
      throw new Error("no PTY in a route listing");
    }),
    agentRunners: new AgentRunnerRegistry(),
    projectRegistry: new ProjectRegistry([]),
    notificationBus: new NotificationBus(),
    taskStore: makeTestTaskStore(),
    apiKey: "k",
    port: 1,
  });
  return router
    .list()
    .filter((r) => r.path.startsWith("/api/"))
    .map((r) => key(r.method, r.path))
    .sort();
}

/** Replaces each `${…}` in a template path: a whole segment is a parameter, a suffix is a query. */
function templatePath(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "$" && raw[i + 1] === "{") {
      let depth = 0;
      let j = i + 1;
      for (; j < raw.length; j++) {
        if (raw[j] === "{") depth++;
        else if (raw[j] === "}" && --depth === 0) break;
      }
      if (out.endsWith("/")) out += ":_";
      i = j;
    } else {
      out += raw[i];
    }
  }
  return out;
}

/** Every `/api/…` path the client side of the host names, read from its source. */
function clientPaths(): { paths: Set<string>; calls: Set<string> } {
  const core = join(here, "../../core");
  const files = readdirSync(core).filter((f) => /^api-(client|sse).*\.ts$/.test(f));
  const paths = new Set<string>();
  const calls = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(core, file), "utf8");
    for (const m of source.matchAll(/["`](?:\$\{[^}]*\})?(\/api\/[^"`\s]*)["`]/g)) {
      paths.add(shape(templatePath(m[1] ?? "")));
    }
    for (const m of source.matchAll(/"(GET|POST|PUT|PATCH|DELETE)",\s*["`](\/api\/[^"`]*)["`]/g)) {
      calls.add(key(m[1] ?? "", templatePath(m[2] ?? "")));
    }
  }
  return { paths, calls };
}

describe("the /api contract", () => {
  it("lists exactly the routes this host serves", () => {
    const listed = contract.routes.filter((r) => r.standalone).map((r) => key(r.method, r.path)).sort();
    expect(servedHere()).toEqual(listed);
  });

  it("names each route once, and every route is served somewhere", () => {
    const keys = contract.routes.map((r) => key(r.method, r.path));
    expect(new Set(keys).size).toBe(keys.length);
    expect(contract.routes.filter((r) => !r.desktop && !r.standalone)).toEqual([]);
  });

  it("lets the ApiClient call only listed routes", () => {
    const { paths, calls } = clientPaths();
    expect(paths.size).toBeGreaterThan(25);
    const listedPaths = new Set(contract.routes.map((r) => shape(r.path)));
    expect([...paths].filter((p) => !listedPaths.has(p))).toEqual([]);
    const listed = new Set(contract.routes.map((r) => key(r.method, r.path)));
    expect(calls.size).toBeGreaterThan(25);
    expect([...calls].filter((c) => !listed.has(c))).toEqual([]);
  });

  it("caps a scrollback read where the desktop does", () => {
    expect(MAX_TAIL_BYTES).toBe(contract.scrollbackMaxBytes);
  });
});
