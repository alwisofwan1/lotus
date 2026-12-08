import type { ServerResponse } from "node:http";

import { describe, expect, it, vi } from "vitest";

import type { ApiClient } from "../../../../core/api-client.js";
import { spawnCwd, spawnHeadlessCell, type HeadlessSpawnDeps } from "../headless-spawn.js";
import type { StructuredSessions } from "../structured-sessions.js";

function setup(hostDefault: string | undefined) {
  const spawn = vi.fn().mockResolvedValue({ paneId: "ss-1", sessionId: "s" });
  const structured = { canRun: () => true, headlessRunners: () => ["claude"], spawn } as unknown as StructuredSessions;
  const out: { status?: number } = {};
  const res = { writeHead: (s: number) => { out.status = s; }, end: () => undefined } as unknown as ServerResponse;
  const deps: HeadlessSpawnDeps = {
    structured,
    api: { listProjects: async () => ({ items: [{ workspaceId: "w", name: "W", path: "/w", lastOpenedAt: 1 }] }) } as unknown as Pick<ApiClient, "listProjects">,
    profiles: () => [{ id: "default" }, { id: "work" }, { id: "other" }],
    hostDefault: () => hostDefault,
  };
  const run = (provider: string, profileId?: string) =>
    spawnHeadlessCell(res, { provider, workspaceId: "w", ...(profileId === undefined ? {} : { profileId }) }, deps);
  return { spawn, out, run, res, deps };
}

describe("spawnHeadlessCell host default account", () => {
  it("runs a Claude cell as the host default when the request names none", async () => {
    const t = setup("work");
    await t.run("claude");
    expect(t.spawn.mock.calls[0]?.[0]).toMatchObject({ profileId: "work" });
  });

  it("lets the request's own profileId win", async () => {
    const t = setup("work");
    await t.run("claude", "other");
    expect(t.spawn.mock.calls[0]?.[0]).toMatchObject({ profileId: "other" });
  });

  it("runs an explicit default with no config dir, over the host's choice (issues/07)", async () => {
    const t = setup("work");
    await t.run("claude", "default");
    expect(t.spawn.mock.calls[0]?.[0]).not.toHaveProperty("profileId");
  });

  it("applies nothing for a non-Claude runner, nor when none or `default` is chosen", async () => {
    for (const [chosen, provider] of [["work", "codex"], [undefined, "claude"], ["default", "claude"]] as const) {
      const t = setup(chosen);
      await t.run(provider);
      expect(t.spawn.mock.calls[0]?.[0]).not.toHaveProperty("profileId");
    }
  });
});

/** #359 F2: a runner that failed to start reached the phone as no answer at all. */
describe("spawnHeadlessCell start failure", () => {
  it("answers 502 naming the runner and its reason", async () => {
    const spawn = vi.fn().mockRejectedValue(new Error("codex did not answer in 30s"));
    const structured = { canRun: () => true, headlessRunners: () => ["codex"], spawn } as unknown as StructuredSessions;
    const out: { status?: number; body?: string } = {};
    const res = {
      writeHead: (s: number) => { out.status = s; },
      end: (b?: string) => { if (b !== undefined) out.body = b; },
    } as unknown as ServerResponse;
    const result = await spawnHeadlessCell(res, { provider: "codex", workspaceId: "w" }, {
      structured,
      api: { listProjects: async () => ({ items: [{ workspaceId: "w", name: "W", path: "/w", lastOpenedAt: 1 }] }) } as unknown as Pick<ApiClient, "listProjects">,
    });
    expect(result).toBeUndefined();
    expect(out.status).toBe(502);
    expect(JSON.parse(out.body ?? "{}")).toEqual({ error: "codex could not start: codex did not answer in 30s" });
  });
});

describe("spawnHeadlessCell cwd (#397)", () => {
  it("starts in the project, a folder inside it, or a chat worktree, and refuses anything else", async () => {
    expect(spawnCwd("/w", undefined, "/state/chat-worktrees")).toBe("/w");
    expect(spawnCwd("/w", "/w/pkg", undefined)).toBe("/w/pkg");
    expect(spawnCwd("/w", "/state/chat-worktrees/fix-ab12cd", "/state/chat-worktrees")).toBe("/state/chat-worktrees/fix-ab12cd");
    expect(spawnCwd("/w", "/state/chat-worktrees", "/state/chat-worktrees")).toBeNull();
    expect(spawnCwd("/w", "/state/chat-worktrees/x", undefined)).toBeNull();
    expect(spawnCwd("/w", "/w-other", undefined)).toBeNull();
    expect(spawnCwd("/w", "/w/../etc", undefined)).toBeNull();

    const t = setup(undefined);
    await spawnHeadlessCell(t.res, { provider: "claude", workspaceId: "w", cwd: "/etc" }, t.deps);
    expect(t.out.status).toBe(403);
    expect(t.spawn).not.toHaveBeenCalled();
    await spawnHeadlessCell(t.res, { provider: "claude", workspaceId: "w", cwd: "/w/pkg" }, t.deps);
    expect(t.spawn.mock.calls[0]?.[0]).toMatchObject({ cwd: "/w/pkg" });
  });
});
