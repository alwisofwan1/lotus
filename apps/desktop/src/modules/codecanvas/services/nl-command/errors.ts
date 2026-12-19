import type { AgentNameResolution, ClarifyCandidate, NlErrorResult, NodeNameResolution } from "./types";

/** Extract clarify candidates from a name/agent resolution — only when it failed as `ambiguous`. */
export function candidatesOf(r: NodeNameResolution | AgentNameResolution): ClarifyCandidate[] | undefined {
  if (r.ok || r.reason !== "ambiguous") return undefined;
  return r.candidates.map((c) => ({ id: c.id, label: c.name }));
}

export function nameError(
  target: string,
  reason: "not-found" | "ambiguous",
  noun = "node",
  candidates?: ClarifyCandidate[],
): NlErrorResult {
  if (reason === "ambiguous") {
    return {
      error: `Multiple ${noun}s named "${target}" — be more specific.`,
      ...(candidates && candidates.length ? { clarify: { ambiguousName: target, candidates } } : {}),
    };
  }
  return { error: `No ${noun} named "${target}" on the canvas.` };
}

/** Actionable error for an unresolvable PROJECT name (phrased for projects, not canvas nodes). */
export function projectNameError(target: string, reason: "not-found" | "ambiguous", candidates?: ClarifyCandidate[]): NlErrorResult {
  if (reason === "ambiguous") {
    return {
      error: `Multiple projects match "${target}" — be more specific.`,
      ...(candidates && candidates.length ? { clarify: { ambiguousName: target, candidates } } : {}),
    };
  }
  return { error: `No open project named "${target}".` };
}
