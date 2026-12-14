import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ApiClient } from "../api-client.js";
import { ApiError } from "../api-error.js";
import { requestTimeoutMs } from "../api-client-timeouts.js";

describe("requestTimeoutMs", () => {
  it("gives an ordinary call 15 s", () => {
    expect(requestTimeoutMs("GET", "/api/fleet?page=1")).toBe(15_000);
    expect(requestTimeoutMs("POST", "/api/fleet/read")).toBe(15_000);
  });

  it("gives a call that starts an agent or a clone 60 s", () => {
    expect(requestTimeoutMs("POST", "/api/fleet/spawn")).toBe(60_000);
    expect(requestTimeoutMs("POST", "/api/fleet/dispatch")).toBe(60_000);
    expect(requestTimeoutMs("POST", "/api/projects/clone")).toBe(60_000);
  });

  it("gives dictation 90 s: a long recording is uploaded, then the provider has 60 s", () => {
    expect(requestTimeoutMs("POST", "/api/stt/transcribe")).toBe(90_000);
  });
});

describe("ApiClient timeout", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it("gives up on a backend that never answers, with a 504 that names the call", async () => {
    server = createServer(() => {});
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const client = new ApiClient(`http://127.0.0.1:${port}`, "k", () => 50);
    const started = Date.now();
    const failed = await client.listSessions().catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ApiError);
    expect((failed as ApiError).status).toBe(504);
    expect((failed as ApiError).message).toContain("GET /api/sessions");
    expect(Date.now() - started).toBeLessThan(2_000);
    server.closeAllConnections();
  });
});

describe("ApiClient empty answers", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it("takes a 200 with no body as done: the desktop answers a write that way", async () => {
    server = createServer((_req, res) => {
      res.writeHead(200);
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const client = new ApiClient(`http://127.0.0.1:${port}`, "k");
    await expect(client.writeToSession("s-1", "hi")).resolves.toBeUndefined();
  });
});
