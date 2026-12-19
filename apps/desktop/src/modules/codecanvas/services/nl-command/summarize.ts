import type { NlResolution } from "./types";

// ─── Feedback aggregation ───────────────────────────────────────────────────────

function article(noun: string): string {
  return /^[aeiou]/i.test(noun.trim()) ? "an" : "a";
}
function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Collapses a resolved batch into concise trace + spoken feedback. Adjacent resolutions sharing a
 * {@link NlResolution.group} (verb + singular noun) are counted into one phrase, and consecutive
 * groups with the same verb share that verb once — so "spawn 3 codex and 2 claude" reads as
 * "Spawning 3 Codex agents and 2 Claude agents" instead of five repeated lines. Ungrouped resolutions
 * pass through with their own `summary` (trace) / `speak` (voice), preserving batch order. Pure.
 */
export function summarizeResolutions(batch: NlResolution[]): { trace: string; speak: string } {
  type Run =
    | { kind: "group"; verb: string; noun: string; count: number }
    | { kind: "item"; summary: string; speak: string };
  const runs: Run[] = [];
  for (const r of batch) {
    const last = runs[runs.length - 1];
    if (r.group) {
      if (last?.kind === "group" && last.verb === r.group.verb && last.noun === r.group.noun) {
        last.count += 1;
      } else {
        runs.push({ kind: "group", verb: r.group.verb, noun: r.group.noun, count: 1 });
      }
    } else {
      runs.push({ kind: "item", summary: r.summary, speak: r.speak });
    }
  }

  const nounPhrase = (noun: string, count: number) =>
    count === 1 ? `${article(noun)} ${noun}` : `${count} ${noun}s`;

  const traceSegs: string[] = [];
  const speakSegs: string[] = [];
  for (let i = 0; i < runs.length; ) {
    const run = runs[i];
    if (run.kind === "item") {
      traceSegs.push(run.summary);
      if (run.speak) speakSegs.push(run.speak);
      i++;
      continue;
    }
    // Coalesce adjacent groups that share this verb into one phrase ("Spawning A and B").
    const verb = run.verb;
    const nouns: string[] = [];
    for (; i < runs.length; i++) {
      const g = runs[i];
      if (g.kind !== "group" || g.verb !== verb) break;
      nouns.push(nounPhrase(g.noun, g.count));
    }
    const phrase = `${verb} ${joinAnd(nouns)}`;
    traceSegs.push(phrase);
    speakSegs.push(phrase);
  }
  return { trace: traceSegs.join(" · "), speak: speakSegs.join(". ") };
}
