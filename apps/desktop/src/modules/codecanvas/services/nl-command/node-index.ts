import { buildAgentRunnerAliases } from "../canvas-agent-aliases";
import { browserDisplayName, browserDefaultName, browserHost } from "../browser-node-identity";
import { terminalAliases, terminalDisplayName } from "../terminal/terminal-node-identity";
import type { CanvasNodeRef } from "./types";

/** The human name a node is addressed by. Defensive — runtime node data is loosely typed. */
export function nodeDisplayName(kind: string, data: Record<string, unknown>): string {
  const s = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  switch (kind) {
    case "agent":
    case "team":
      return s(data.name);
    case "task":
    case "plan":
    case "context":
    case "critic":
    case "human-gate":
      return s(data.title);
    case "note":
      return s(data.content).split("\n").map((line) => line.trim()).find(Boolean) ?? "";
    case "terminal":
      return terminalDisplayName({ label: data.label, terminalNumber: data.terminalNumber });
    case "browser":
      return browserDisplayName({
        browserNumber: typeof data.browserNumber === "number" ? data.browserNumber : undefined,
        label: s(data.label),
        pageTitle: s(data.pageTitle),
        url: s(data.url),
      });
    case "music":
      // Fixed handle so "close the music player" / "focus player" resolve by name.
      return "Music Player";
    default:
      return s(data.title) || s(data.name);
  }
}

/** Builds the name index the resolver matches against. Nodes without a usable name are skipped. */
export function buildNodeIndex(nodes: Array<{ id: string; type?: string; data?: unknown }>): CanvasNodeRef[] {
  const refs: CanvasNodeRef[] = [];
  const runnerSeen = new Map<string, number>();
  for (const node of nodes) {
    if (!node.type) continue;
    const data = (node.data ?? {}) as Record<string, unknown>;
    const name = nodeDisplayName(node.type, data);
    if (!name) continue;
    if (node.type === "agent") {
      const runner = typeof data.runner === "string" ? data.runner.trim().toLowerCase() : "";
      const ordinal = runner ? (runnerSeen.get(runner) ?? 0) + 1 : undefined;
      if (runner && ordinal) runnerSeen.set(runner, ordinal);
      const aliases = buildAgentRunnerAliases({
        name,
        runner: data.runner,
        runnerLabel: data.runnerLabel ?? data.runnerName,
        runnerCommand: data.runnerCommand,
        runnerOrdinal: ordinal,
      });
      refs.push({ id: node.id, kind: node.type, name, ...(aliases.length ? { aliases } : {}) });
    } else if (node.type === "terminal") {
      const aliases = terminalAliases({ label: data.label, terminalNumber: data.terminalNumber });
      refs.push({ id: node.id, kind: node.type, name, ...(aliases.length ? { aliases } : {}) });
    } else if (node.type === "browser") {
      const browserNumber = typeof data.browserNumber === "number" ? data.browserNumber : undefined;
      const fallbackName = browserDefaultName(browserNumber);
      const host = browserHost(typeof data.url === "string" ? data.url : "");
      const aliases = Array.from(new Set([fallbackName, host].filter((alias) => alias && alias !== name)));
      refs.push({ id: node.id, kind: node.type, name, ...(aliases.length ? { aliases } : {}) });
    } else {
      refs.push({ id: node.id, kind: node.type, name });
    }
  }
  // Frame membership, so "take T2 out of frame Auth" can check T2 is in Auth.
  const frameOf = new Map<string, string>();
  for (const node of nodes) {
    const fid = (node.data as { frameId?: unknown } | undefined)?.frameId;
    if (typeof fid === "string" && fid) frameOf.set(node.id, fid);
  }
  return frameOf.size === 0 ? refs : refs.map((r) => (frameOf.has(r.id) ? { ...r, frameId: frameOf.get(r.id) } : r));
}
