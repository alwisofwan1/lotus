import { describe, expect, it, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";

import { buildClaudePermissionHookScript, withClaudePermissionHook } from "../hook-script.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lotus-perm-hook-"));
  dirs.push(dir);
  return dir;
}

/** Runs the real script under `sh` without blocking the event loop, so a test listener can answer. */
function run(script: string, env: NodeJS.ProcessEnv, stdin: string): Promise<{ code: number | null; out: string }> {
  const path = join(tempDir(), "hook.sh");
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  const child = spawn("sh", [path], { env: { PATH: "/usr/bin:/bin", ...env } });
  let out = "";
  child.stdout.on("data", (c) => { out += String(c); });
  child.stdin.end(stdin);
  return new Promise((resolve) => child.on("exit", (code) => resolve({ code, out })));
}

async function listener(answer: (body: string) => { status: number; body: string }) {
  const seen: Array<{ url: string; pane: string; auth: string; body: string }> = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += String(c); });
    req.on("end", () => {
      seen.push({ url: req.url ?? "", pane: String(req.headers["x-lotus-pane-id"] ?? ""), auth: String(req.headers.authorization ?? ""), body });
      const reply = answer(body);
      res.writeHead(reply.status);
      res.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const discovery = join(tempDir(), "lotus-mcp-ipc.json");
  writeFileSync(discovery, JSON.stringify({ port: (server.address() as { port: number }).port, secret: "s3cret" }));
  return { seen, discovery, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const payload = JSON.stringify({ session_id: "s-1", tool_name: "Bash", tool_input: { command: "ls" } });
const decision = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';

describe("buildClaudePermissionHookScript", () => {
  it("posts Claude's payload untouched and prints the host's decision", async () => {
    const host = await listener(() => ({ status: 200, body: decision }));
    try {
      const r = await run(buildClaudePermissionHookScript({ discoveryPath: host.discovery }), { LOTUS_PANE_ID: "pane-7" }, payload);
      expect(r).toEqual({ code: 0, out: decision });
      expect(host.seen).toEqual([{ url: "/v1/hook/permission", pane: "pane-7", auth: "Bearer s3cret", body: payload }]);
    } finally {
      await host.close();
    }
  });

  /** Printing nothing is "no decision": the TUI dialog decides, so a broken host never blocks a tool. */
  it("prints nothing and exits 0 when the host fails", async () => {
    const host = await listener(() => ({ status: 500, body: decision }));
    try {
      const r = await run(buildClaudePermissionHookScript({ discoveryPath: host.discovery }), { LOTUS_PANE_ID: "pane-7" }, payload);
      expect(r).toEqual({ code: 0, out: "" });
    } finally {
      await host.close();
    }
  });

  it("does nothing outside a Lotus pane, or with no host advertised", async () => {
    const host = await listener(() => ({ status: 200, body: decision }));
    try {
      expect(await run(buildClaudePermissionHookScript({ discoveryPath: host.discovery }), {}, payload)).toEqual({ code: 0, out: "" });
      expect(host.seen).toHaveLength(0);
    } finally {
      await host.close();
    }
    const missing = buildClaudePermissionHookScript({ discoveryPath: "/nonexistent/ipc.json" });
    expect(await run(missing, { LOTUS_PANE_ID: "pane-7" }, payload)).toEqual({ code: 0, out: "" });
  });
});

describe("withClaudePermissionHook", () => {
  const PATH = "/home/op/.lotus/claude-agent-permission-hook.sh";

  it("registers the hook with the full ten-minute timeout a held approval needs", () => {
    expect(withClaudePermissionHook({}, PATH)).toEqual({
      hooks: { PermissionRequest: [{ matcher: "*", hooks: [{ type: "command", command: PATH, timeout: 600 }] }] },
    });
  });

  it("is idempotent and keeps everyone else's entries", () => {
    const other = { matcher: "*", hooks: [{ type: "command", command: "/opt/other.sh" }] };
    const once = withClaudePermissionHook({ model: "x", hooks: { PermissionRequest: [other], Stop: [] } }, PATH);
    const twice = withClaudePermissionHook(once, PATH);
    expect(twice).toEqual(once);
    expect(twice["model"]).toBe("x");
    expect((twice["hooks"] as Record<string, unknown[]>)["PermissionRequest"]).toHaveLength(2);
    expect((twice["hooks"] as Record<string, unknown[]>)["PermissionRequest"]?.[0]).toEqual(other);
  });
});
