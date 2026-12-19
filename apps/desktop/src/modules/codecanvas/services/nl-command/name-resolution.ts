import { normalizeNameQuery, foldForMatch } from "../canvas-name-match";
import { levenshtein } from "../runner-fuzzy";
import type { AgentStatusSnapshot } from "../agent-status-registry";
import type { AgentNameResolution, CanvasNodeRef, CanvasProjectRef, NodeNameResolution } from "./types";

/**
 * Resolves a person-style agent name to its node id (the cross-agent coordination handle).
 * Case-insensitive; never guesses — duplicate display names report `ambiguous` so the bar can ask.
 * Scoped to the LIVE roster (not all agent nodes) because dispatch targets a running session.
 */
function agentNames(agent: AgentStatusSnapshot): string[] {
  return [agent.name, ...(agent.aliases ?? [])].filter(Boolean);
}

function uniqueAgents(agents: AgentStatusSnapshot[]): AgentStatusSnapshot[] {
  const byId = new Map<string, AgentStatusSnapshot>();
  for (const agent of agents) {
    if (!byId.has(agent.id)) byId.set(agent.id, agent);
  }
  return Array.from(byId.values());
}

function ambiguousAgents(matches: AgentStatusSnapshot[]): AgentNameResolution {
  return { ok: false, reason: "ambiguous", candidates: matches.map((agent) => ({ id: agent.id, name: agent.name })) };
}

export function resolveAgentByName(name: string, roster: AgentStatusSnapshot[]): AgentNameResolution {
  const query = normalizeNameQuery(name);
  if (!query) return { ok: false, reason: "not-found" };

  const exact = uniqueAgents(roster.filter((agent) => agentNames(agent).some((candidate) => normalizeNameQuery(candidate) === query)));
  if (exact.length === 1) return { ok: true, id: exact[0].id };
  if (exact.length > 1) return ambiguousAgents(exact);

  const partial = uniqueAgents(roster.filter((agent) => agentNames(agent).some((candidate) => normalizeNameQuery(candidate).includes(query))));
  if (partial.length === 1) return { ok: true, id: partial[0].id };
  if (partial.length > 1) return ambiguousAgents(partial);

  const foldedQuery = foldForMatch(name);
  const folded = uniqueAgents(roster.filter((agent) => agentNames(agent).some((candidate) => foldForMatch(candidate) === foldedQuery)));
  if (folded.length === 1) return { ok: true, id: folded[0].id };
  if (folded.length > 1) return ambiguousAgents(folded);

  const threshold = Math.min(2, Math.floor(foldedQuery.length / 4));
  if (threshold >= 1) {
    const scored = uniqueAgents(roster)
      .map((agent) => ({ agent, dist: Math.min(...agentNames(agent).map((candidate) => levenshtein(foldForMatch(candidate), foldedQuery))) }))
      .filter((score) => score.dist <= threshold)
      .sort((a, b) => a.dist - b.dist);
    if (scored.length === 1) return { ok: true, id: scored[0].agent.id };
    if (scored.length > 1) {
      if (scored[1].dist - scored[0].dist >= 1) return { ok: true, id: scored[0].agent.id };
      return ambiguousAgents(scored.map((score) => score.agent));
    }
  }

  return { ok: false, reason: "not-found" };
}

/**
 * Resolves a spoken/typed project name to a single open project. Reuses {@link resolveNodeByName}'s
 * four-tier matcher (exact → substring → fold-exact → conservative fuzzy) by viewing each project as a
 * node ref, so project switching inherits the same transcription tolerance as node targeting.
 */
export function resolveProjectByName(name: string, projects: CanvasProjectRef[]): NodeNameResolution {
  const refs: CanvasNodeRef[] = projects.map((p) => ({
    id: p.id,
    kind: "project",
    name: p.name,
    ...(p.aliases && p.aliases.length ? { aliases: p.aliases } : {}),
  }));
  return resolveNodeByName(name, refs);
}

function refNames(ref: CanvasNodeRef): string[] {
  return [ref.name, ...(ref.aliases ?? [])].filter(Boolean);
}

export function uniqueRefs(refs: CanvasNodeRef[]): CanvasNodeRef[] {
  const byId = new Map<string, CanvasNodeRef>();
  for (const ref of refs) {
    if (!byId.has(ref.id)) byId.set(ref.id, ref);
  }
  return Array.from(byId.values());
}

/**
 * Resolves a human name to a single node id. Exact (case-insensitive) wins; if none, falls back to a
 * unique substring match so "the auth task" finds "Fix auth bug". Never guesses — multiple matches at
 * either tier report `ambiguous` so the bar can ask. `opts.kind` constrains the search to node kinds.
 */
export function resolveNodeByName(
  name: string,
  refs: CanvasNodeRef[],
  opts?: { kind?: string | readonly string[] },
): NodeNameResolution {
  const query = normalizeNameQuery(name);
  if (!query) return { ok: false, reason: "not-found" };
  const kinds = opts?.kind ? (Array.isArray(opts.kind) ? opts.kind : [opts.kind]) : null;
  const pool = kinds ? refs.filter((r) => kinds.includes(r.kind)) : refs;

  const exact = uniqueRefs(pool.filter((r) => refNames(r).some((name) => normalizeNameQuery(name) === query)));
  if (exact.length === 1) return { ok: true, id: exact[0].id, ref: exact[0] };
  if (exact.length > 1) return { ok: false, reason: "ambiguous", candidates: exact };

  const partial = uniqueRefs(pool.filter((r) => refNames(r).some((name) => normalizeNameQuery(name).includes(query))));
  if (partial.length === 1) return { ok: true, id: partial[0].id, ref: partial[0] };
  if (partial.length > 1) return { ok: false, reason: "ambiguous", candidates: partial };

  // Tier 3 — fold-exact: tolerate spoken-number slips ("Browser two"/"browser too" → "Browser 2").
  const fq = foldForMatch(name);
  const folded = uniqueRefs(pool.filter((r) => refNames(r).some((n) => foldForMatch(n) === fq)));
  if (folded.length === 1) return { ok: true, id: folded[0].id, ref: folded[0] };
  if (folded.length > 1) return { ok: false, reason: "ambiguous", candidates: folded };

  // Tier 4 — conservative fuzzy: recover a 1–2 char transcription slip, ambiguity-aware. The threshold
  // scales with query length (short queries demand near-exact) so an unrelated word never matches, and
  // two candidates that tie (or nearly tie) report `ambiguous` rather than guessing.
  const threshold = Math.min(2, Math.floor(fq.length / 4));
  if (threshold >= 1) {
    const scored = uniqueRefs(pool)
      .map((r) => ({ ref: r, dist: Math.min(...refNames(r).map((n) => levenshtein(foldForMatch(n), fq))) }))
      .filter((s) => s.dist <= threshold)
      .sort((a, b) => a.dist - b.dist);
    if (scored.length === 1) return { ok: true, id: scored[0].ref.id, ref: scored[0].ref };
    if (scored.length > 1) {
      if (scored[1].dist - scored[0].dist >= 1) return { ok: true, id: scored[0].ref.id, ref: scored[0].ref };
      return { ok: false, reason: "ambiguous", candidates: scored.map((s) => s.ref) };
    }
  }

  return { ok: false, reason: "not-found" };
}
