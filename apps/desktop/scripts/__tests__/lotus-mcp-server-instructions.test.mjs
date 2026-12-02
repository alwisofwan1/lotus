import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { __testables, SERVER_INSTRUCTIONS } from "../lotus-mcp-server.mjs";

const { buildServer, serverInstructionsFor, browserSurface, BROWSER_LEAD, CODEX_INSTRUCTIONS_CUT } = __testables;

const CANVAS = { AGENT_CANVAS_API: "http://127.0.0.1:1", AGENT_CANVAS_API_KEY: "k", AGENT_CANVAS_TERMINAL_ID: "t1" };
const CHAT = { LOTUS_CHAT_THREAD_ID: "thread-1" };
const CODE = { LOTUS_PANE_ID: "pane-1" };

async function handshake(env) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildServer(env).connect(serverSide);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(clientSide);
  const text = client.getInstructions();
  await client.close();
  return text;
}

// Claude Code defers MCP tools; the handshake instructions are what points it at Lotus panes.
describe("lotus MCP server instructions", () => {
  it("are sent in the initialize handshake", async () => {
    const text = await handshake({});
    expect(text).toBe(SERVER_INSTRUCTIONS);
    expect(text).toContain("lotus_list_fleet");
    expect(text).toContain("lotus_dispatch_to_cell");
    expect(text).toContain("ListAgents");
    expect(text.length).toBeLessThan(2048);
  });

  it("say nothing about a browser outside a Lotus surface", () => {
    expect(SERVER_INSTRUCTIONS).not.toContain("lotus_browser_");
  });

  it.each([
    ["chat", CHAT, "Preview beside this chat"],
    ["code", CODE, "Browser pane beside you"],
    ["canvas", CANVAS, "Canvas Browser Node"],
  ])("in %s, lead with the browser the user watches there", async (surface, env, where) => {
    const text = await handshake(env);
    expect(text.startsWith(BROWSER_LEAD[surface])).toBe(true);
    expect(text.slice(0, CODEX_INSTRUCTIONS_CUT)).toContain(where);
    expect(text.slice(0, CODEX_INSTRUCTIONS_CUT)).toContain("Never use Computer Use");
    expect(text).toContain("lotus_list_fleet");
    expect(text.length).toBeLessThan(2048);
  });

  it("keep each lead whole inside what Codex shows", () => {
    for (const lead of Object.values(BROWSER_LEAD)) expect(lead.length).toBeLessThanOrEqual(CODEX_INSTRUCTIONS_CUT);
  });

  it("pick the surface the way the browser tools are listed: Canvas, then Chat, then Code", () => {
    expect(browserSurface({ ...CANVAS, ...CHAT, ...CODE })).toBe("canvas");
    expect(browserSurface({ ...CHAT, ...CODE })).toBe("chat");
    expect(browserSurface(CODE)).toBe("code");
    expect(browserSurface({ AGENT_CANVAS_TERMINAL_ID: "t1" })).toBeNull();
  });

  it("name no browser in a pane of the other Lotus instance, whose tools are not listed", () => {
    const env = { ...CHAT, LOTUS_PROFILE_KEY: "other" };
    expect(browserSurface(env, "mine")).toBeNull();
    expect(serverInstructionsFor(env, "mine")).not.toContain("lotus_browser_");
  });
});
