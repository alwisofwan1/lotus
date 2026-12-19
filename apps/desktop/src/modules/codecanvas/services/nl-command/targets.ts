import { str } from "./args";
import { nameError } from "./errors";
import { resolveNodeByName, uniqueRefs } from "./name-resolution";
import type { NlCommandContext, NlTarget, NodesResolution } from "./types";

/** Coerce the legacy string target to the union form. Object targets pass through unchanged. */
export function normalizeNlTarget(target: string | NlTarget): NlTarget {
  return typeof target === "string" ? { kind: "byName", name: target } : target;
}

/** True for a target that resolves to a *set* of nodes (fanned out), not a single named node. */
export function isCollectiveTarget(target: string | NlTarget): boolean {
  return normalizeNlTarget(target).kind !== "byName";
}

/** Human noun for a node kind, used in collective error messages and grouped feedback. */
export function kindNoun(kind: string): string {
  return kind === "human-gate" ? "human gate" : kind;
}

/**
 * Resolves a {@link NlTarget} to the set of nodes it selects. `byName` returns the single matched node
 * (or a name error). The collective kinds return every matching node so the caller can fan out one
 * effect per node: `byType` filters by node kind (quantifier "all" = all of that kind, "count" = the
 * first N), `selection` is the current selection, `lastMentioned` is wired in Slice 4. Empty results
 * are an actionable error, never a silent no-op.
 */
export function resolveNodesByTarget(target: NlTarget, ctx: NlCommandContext): NodesResolution {
  switch (target.kind) {
    case "byName": {
      const r = resolveNodeByName(target.name, ctx.nodeRefs);
      return r.ok ? { ok: true, refs: [r.ref] } : { ok: false, error: nameError(target.name, r.reason).error };
    }
    case "byType": {
      const pool = uniqueRefs(ctx.nodeRefs.filter((ref) => ref.kind === target.nodeType));
      if (pool.length === 0) return { ok: false, error: `No ${kindNoun(target.nodeType)} nodes on the canvas.` };
      if (target.quantifier === "count") {
        const n = target.count ?? 1;
        return { ok: true, refs: pool.slice(0, Math.max(1, n)) };
      }
      return { ok: true, refs: pool };
    }
    case "selection": {
      const selected = new Set(ctx.selectedNodeIds ?? []);
      const refs = uniqueRefs(ctx.nodeRefs.filter((ref) => selected.has(ref.id)));
      if (refs.length === 0) return { ok: false, error: "Nothing is selected." };
      return { ok: true, refs };
    }
    case "lastMentioned": {
      const ids = new Set(ctx.lastMentionedIds ?? []);
      const refs = uniqueRefs(ctx.nodeRefs.filter((ref) => ids.has(ref.id)));
      if (refs.length === 0) return { ok: false, error: "Nothing recent to refer to." };
      // Preserve the order the ids were mentioned in, not node-index order.
      const order = new Map((ctx.lastMentionedIds ?? []).map((id, i) => [id, i]));
      refs.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return { ok: true, refs };
    }
  }
}

/**
 * Parse a raw `target` arg (from the model/tool call) into an {@link NlTarget}, or null if invalid.
 * Accepts the legacy plain string (→ byName) and the discriminated object form. `byType` with
 * quantifier "count" requires a positive count; anything malformed returns null so the caller emits
 * its own "which node?" error.
 */
export function parseNlTargetArg(raw: unknown): NlTarget | null {
  if (typeof raw === "string") {
    const s = raw.trim();
    return s ? { kind: "byName", name: s } : null;
  }
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    switch (str(o.kind)) {
      case "byName": {
        const name = str(o.name);
        return name ? { kind: "byName", name } : null;
      }
      case "byType": {
        const nodeType = str(o.nodeType);
        if (!nodeType) return null;
        const quantifier = str(o.quantifier) === "count" ? "count" : "all";
        if (quantifier === "count") {
          const count = typeof o.count === "number" && o.count >= 1 ? Math.floor(o.count) : null;
          return count ? { kind: "byType", nodeType, quantifier, count } : null;
        }
        return { kind: "byType", nodeType, quantifier };
      }
      case "selection":
        return { kind: "selection" };
      case "lastMentioned":
        return { kind: "lastMentioned" };
      default:
        return null;
    }
  }
  return null;
}

/** English phrasing of a close target, for the single-node speak() path (collectives phrase per node). */
export function describeCloseTarget(target: string | NlTarget): string {
  const t = normalizeNlTarget(target);
  switch (t.kind) {
    case "byName":
      return t.name;
    case "byType":
      return t.quantifier === "count" ? `${t.count} ${kindNoun(t.nodeType)}s` : `all ${kindNoun(t.nodeType)}s`;
    case "selection":
      return "the selection";
    case "lastMentioned":
      return "them";
  }
}
