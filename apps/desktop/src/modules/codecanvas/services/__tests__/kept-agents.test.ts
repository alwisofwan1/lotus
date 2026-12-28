import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPersistentPtyPoolForTests, createPersistentPty } from "@/lib/pty-session-pool";
import type { PtySessionController } from "@/lib/pty-session-controller";
import { agentIdentityRegistry } from "../agent-identity-registry";
import { agentTurnRegistry } from "../agent-turn-registry";
import { clearKeptAgentsForTests, rememberKeptAgents } from "../kept-agents";
import { agentNamed, agentToLandOn, livePaneIds, projectActivities } from "../project-activity";
import { createProjectVisits } from "../project-visits";

const PANE = "canvas:p2:n1";
const agent = { paneId: PANE, nodeId: "n1", projectId: "p2", name: "Nia", turn: "idle", atMs: 0 };
const now = Date.now();

beforeEach(() => localStorage.clear());
afterEach(() => {
  clearKeptAgentsForTests();
  clearPersistentPtyPoolForTests();
  agentIdentityRegistry.forget(PANE);
  agentTurnRegistry.clear(PANE);
});

describe("agents kept across a restart of Lotus", () => {
  it("shows one that finished while Lotus was closed, before its board is drawn", () => {
    createProjectVisits().leave("p2", now - 5_000);
    const visits = createProjectVisits(); // what the next run reads back
    rememberKeptAgents([{ ...agent, atMs: now - 1_000 }]);
    const activity = projectActivities(livePaneIds(), now, { visits }).get("p2");
    expect(activity?.finished).toEqual([{ nodeId: "n1", name: "Nia" }]);
    expect(agentToLandOn(activity)).toBe("n1");
  });

  it("finds one that never reported anything, and tells the menu to look again", () => {
    const seen = vi.fn();
    const stop = agentTurnRegistry.subscribe(seen);
    rememberKeptAgents([{ ...agent, turn: null, atMs: null }]);
    stop();
    expect(seen).toHaveBeenCalled();
    expect(agentNamed(projectActivities(livePaneIds(), now).get("p2"), "ni")?.nodeId).toBe("n1");
  });

  it("leaves a pane to the pool once its board was drawn, also after it was closed there", () => {
    rememberKeptAgents([agent]);
    createPersistentPty(PANE, "canvas:p2", {} as PtySessionController);
    expect(livePaneIds()).toEqual([PANE]);
    clearPersistentPtyPoolForTests();
    expect(livePaneIds()).toEqual([]);
  });

  it("drops an agent its machine no longer lists, and leaves the other machines alone", () => {
    rememberKeptAgents([agent]);
    rememberKeptAgents([{ ...agent, paneId: "canvas:p3:n7" }], "dev@vps:22");
    rememberKeptAgents([], "dev@vps:22");
    expect(livePaneIds()).toEqual([PANE]);
  });

  it("does not repaint the menu when a poll brings nothing new", () => {
    rememberKeptAgents([{ ...agent, atMs: now }], "dev@vps:22");
    const version = agentTurnRegistry.version();
    rememberKeptAgents([{ ...agent, atMs: now }], "dev@vps:22");
    expect(agentTurnRegistry.version()).toBe(version);
  });

  it("does not overwrite the name a drawn board gave", () => {
    agentIdentityRegistry.record(PANE, { name: "Mira", nodeId: "n1", projectId: "p2" });
    rememberKeptAgents([agent]);
    expect(agentIdentityRegistry.get(PANE)?.name).toBe("Mira");
  });
});
