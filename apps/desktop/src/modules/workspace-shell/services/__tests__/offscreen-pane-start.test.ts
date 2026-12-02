import { describe, expect, it, vi } from "vitest";

import type { Workspace } from "@/modules/codespace/components/types";
import { OFFSCREEN_GEOMETRY, startOffscreenPane, type OffscreenStartPorts } from "../offscreen-pane-start";

function workspaceWith(cell: Record<string, unknown>): Workspace {
  return { id: "ws-1", cwd: "/repo", cells: [{ id: "pane-1", cwd: "/repo", type: "terminal", ...cell }] } as unknown as Workspace;
}

function ports(has = false) {
  const calls: string[] = [];
  const create = vi.fn(() => {
    calls.push("create");
    return { connectPromise: Promise.resolve() };
  });
  const detach = vi.fn(() => calls.push("detach"));
  const write = vi.fn((_paneId: string, data: string) => calls.push(`write ${JSON.stringify(data)}`));
  return { calls, create, detach, write, ports: { has: () => has, create, detach, write } as unknown as OffscreenStartPorts };
}

/**
 * Found live 2026-11-30: a pane spawned from the phone into a workspace that was not on screen sat
 * with no process until the operator opened it, and its first prompt was lost.
 */
describe("startOffscreenPane", () => {
  it("starts a direct-launch pane with no view, then detaches it for the view to reattach", () => {
    const p = ports();
    const started = startOffscreenPane(workspaceWith({ terminalCommand: ["claude"], claudeAccount: "acme" }), "pane-1", p.ports);

    expect(started).toBe(true);
    expect(p.create).toHaveBeenCalledWith(expect.objectContaining({
      paneId: "pane-1",
      workspaceId: "ws-1",
      cwd: "/repo",
      command: ["claude"],
      claudeAccount: "acme",
      ...OFFSCREEN_GEOMETRY,
    }));
    expect(p.calls).toEqual(["create", "detach"]);
  });

  it("leaves a pane that already has a session alone", () => {
    const p = ports(true);
    expect(startOffscreenPane(workspaceWith({ terminalCommand: ["claude"] }), "pane-1", p.ports)).toBe(false);
    expect(p.create).not.toHaveBeenCalled();
  });

  /**
   * Found live 2026-12-02 (#359): codex panes are shell-fronted, so they were skipped here and a
   * phone spawn into a workspace not on screen had no process until the operator opened it. The
   * view types nothing into a session it reattaches to, so the command is typed here, once.
   */
  it("starts a shell-fronted pane and types its agent command once the shell is up", async () => {
    const p = ports();
    const started = startOffscreenPane(workspaceWith({ agentCommand: "codex --no-daemon" }), "pane-1", p.ports);

    expect(started).toBe(true);
    expect(p.create).toHaveBeenCalledWith(expect.objectContaining({ paneId: "pane-1", command: undefined }));
    expect(p.calls).toEqual(["create", "detach"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(p.calls).toEqual(["create", "detach", 'write "codex --no-daemon\\r"']);
    expect(p.write).toHaveBeenCalledWith("pane-1", "codex --no-daemon\r", expect.objectContaining({ intent: "initial-command" }));
  });

  it("types nothing when the shell failed to start", async () => {
    const p = ports();
    p.create.mockImplementation(() => ({ connectPromise: Promise.reject(new Error("no pty")) }));
    startOffscreenPane(workspaceWith({ agentCommand: "codex" }), "pane-1", p.ports);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(p.write).not.toHaveBeenCalled();
  });

  it("does not start a plain shell pane, which has nothing to launch", () => {
    const p = ports();
    expect(startOffscreenPane(workspaceWith({}), "pane-1", p.ports)).toBe(false);
    expect(p.create).not.toHaveBeenCalled();
  });

  it("does nothing for a pane that is gone", () => {
    const p = ports();
    expect(startOffscreenPane(workspaceWith({ terminalCommand: ["claude"] }), "pane-2", p.ports)).toBe(false);
  });
});
