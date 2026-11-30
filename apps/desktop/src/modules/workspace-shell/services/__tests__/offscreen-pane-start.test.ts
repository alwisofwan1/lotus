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
  return { calls, create, detach, ports: { has: () => has, create, detach } as unknown as OffscreenStartPorts };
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

  /** A shell-fronted pane needs its agent command typed, and only the mounted view does that. */
  it("does not start a pane that has no command of its own", () => {
    const p = ports();
    expect(startOffscreenPane(workspaceWith({ agentCommand: "claude" }), "pane-1", p.ports)).toBe(false);
    expect(p.create).not.toHaveBeenCalled();
  });

  it("does nothing for a pane that is gone", () => {
    const p = ports();
    expect(startOffscreenPane(workspaceWith({ terminalCommand: ["claude"] }), "pane-2", p.ports)).toBe(false);
  });
});
