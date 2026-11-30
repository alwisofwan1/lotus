import { describe, it, expect, afterEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IPty } from "node-pty";
import { createApp } from "../../app.js";
import { AgentRunnerRegistry } from "../../agent/registry.js";
import { ProjectRegistry } from "../../projects/registry.js";
import { NotificationBus } from "../../notifications/bus.js";
import { SwarmTaskStore } from "../../tasks/store.js";
import { PtyManager } from "../../pty/manager.js";
import { ApiClient } from "../../../core/api-client.js";
import { ApiError } from "../../../core/api-error.js";

const API_KEY = "size-key";

function fakePty(): IPty {
  const disp = { dispose: vi.fn() };
  return {
    pid: 1, cols: 160, rows: 40, process: "sh", handleFlowControl: false,
    onData: () => disp, onExit: () => disp,
    write: vi.fn(), resize: vi.fn(), kill: vi.fn(), clear: vi.fn(), pause: vi.fn(), resume: vi.fn(),
  };
}

let server: Server;
async function start(): Promise<{ url: string; pty: IPty; id: string; api: ApiClient }> {
  const pty = fakePty();
  const manager = new PtyManager(() => pty);
  const { id } = manager.create({ cols: 160, rows: 40 });
  server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  server.on("request", createApp({
    ptyManager: manager,
    agentRunners: new AgentRunnerRegistry(),
    projectRegistry: new ProjectRegistry([]),
    notificationBus: new NotificationBus(),
    taskStore: new SwarmTaskStore({ baseDir: mkdtempSync(join(tmpdir(), "size-")) }),
    apiKey: API_KEY,
    port,
  }));
  const url = `http://127.0.0.1:${port}`;
  return { url, pty, id, api: new ApiClient(url, API_KEY) };
}

function post(url: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(body),
  });
}

describe("/api/sessions/:id/size on a standalone host", () => {
  afterEach(async () => { await new Promise<void>((r) => server.close(() => r())); });

  it("holds, renews and releases through the same client the mobile façade uses", async () => {
    const { pty, id, api } = await start();
    const held = await api.holdSessionSize(id, { cols: 54, rows: 30 });
    expect(held).toEqual({ held: true, token: expect.any(Number) });
    expect(pty.resize).toHaveBeenLastCalledWith(54, 30);

    expect(await api.holdSessionSize(id, { cols: 54, rows: 30, token: held.token! })).toEqual(held);
    await api.releaseSessionSize(id, held.token!);
    expect(pty.resize).toHaveBeenLastCalledWith(160, 40);
  });

  it("answers held:false to a renewal after another client resized the pane", async () => {
    const { url, pty, id, api } = await start();
    const held = await api.holdSessionSize(id, { cols: 54, rows: 30 });
    expect((await post(url, `/api/sessions/${id}/resize`, { cols: 140, rows: 38 })).status).toBe(204);
    expect(pty.resize).toHaveBeenLastCalledWith(140, 38);

    const res = await post(url, `/api/sessions/${id}/size`, { cols: 54, rows: 30, token: held.token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ held: false });
  });

  it("400s a bad size or token and 404s an unknown session", async () => {
    const { url, id } = await start();
    expect((await post(url, `/api/sessions/${id}/size`, { cols: 0, rows: 30 })).status).toBe(400);
    expect((await post(url, `/api/sessions/${id}/size`, { cols: 54, rows: 30, token: "x" })).status).toBe(400);
    expect((await post(url, `/api/sessions/${id}/size/release`, {})).status).toBe(400);
    const missing = new ApiClient(url, API_KEY).holdSessionSize("ghost", { cols: 54, rows: 30 });
    await expect(missing).rejects.toBeInstanceOf(ApiError);
    expect((await post(url, `/api/sessions/ghost/size`, { cols: 54, rows: 30 })).status).toBe(404);
  });

  it("a release for a session that is gone is not an error", async () => {
    const { url } = await start();
    expect((await post(url, "/api/sessions/ghost/size/release", { token: 1 })).status).toBe(204);
  });

  it("requires Bearer auth", async () => {
    const { url, id } = await start();
    const res = await fetch(`${url}/api/sessions/${id}/size`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});
