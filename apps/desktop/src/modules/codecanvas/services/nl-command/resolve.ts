import { batchNodeId } from "./batch-node-id";
import { intentByName } from "./registry";
import { describeCloseTarget, isCollectiveTarget, kindNoun, normalizeNlTarget, resolveNodesByTarget } from "./targets";
import type { CanvasNodeRef, NlCanvasIntent, NlClarifyError, NlClarifySeed, NlCommandContext, NlEffect, NlErrorResult, NlResolution, SpokenAction } from "./types";

/**
 * Language-neutral descriptor for the localized voice channel, derived from the typed intent (plus
 * the resolution for spawn, whose runner label is only known after custom-runner resolution — it is
 * carried in `group.noun` as "<Label> agent"). English phrasing stays in {@link IntentDef.speak};
 * this feeds `localize-confirmation.ts` for id/ja. Returns undefined only for an unknown action.
 */
function spokenActionFor(intent: NlCanvasIntent, resolution: Omit<NlResolution, "speak">): SpokenAction | undefined {
  switch (intent.action) {
    case "spawn_agent":
      return { kind: "spawn", runner: (resolution.group?.noun ?? "agent").replace(/\s*agents?$/i, "").trim() || "agent" };
    case "create_node":
      return { kind: "create", nodeType: intent.nodeType };
    case "arrange":
      return { kind: "arrange" };
    case "focus":
      return { kind: "focus", target: intent.target };
    case "dispatch":
      return { kind: "dispatch", target: intent.target };
    case "say_to_agent":
      return { kind: "say_to_agent", target: intent.target };
    case "close":
      return { kind: "close", target: describeCloseTarget(intent.target) };
    case "close_all":
      return { kind: "close_all" };
    case "run_task":
      return { kind: "run_task", target: intent.target, team: intent.mode === "team" };
    case "open_browser":
      return { kind: "open_browser", ...(intent.target ? { target: intent.target } : {}) };
    case "navigate_browser":
      return { kind: "navigate_browser", target: intent.target ?? "the browser", url: intent.url };
    case "snapshot_browser":
      // Spoken as a dispatch (it IS a dispatch to an agent) — reuses the localizer's dispatch phrasing.
      return { kind: "dispatch", target: intent.target ?? "the agent" };
    case "recover":
      return { kind: "recover", target: intent.target };
    case "make_lead":
      return { kind: "make_lead", target: intent.target };
    case "switch_project":
      return { kind: "switch_project", target: intent.target };
    case "open_page":
      return { kind: "open_page", page: intent.page };
    case "new_project":
      return { kind: "new_project" };
    case "close_project":
      return { kind: "close_project", ...(intent.target ? { target: intent.target } : {}) };
    default:
      return undefined;
  }
}

/** Resolves a parsed NL intent into an executable effect, or an actionable error (with optional
 *  clarification seed when the target was ambiguous). */
export function resolveNlIntent(intent: NlCanvasIntent, ctx: NlCommandContext): NlResolution | NlErrorResult {
  const def = intentByName.get(intent.action);
  if (!def) return { error: "That request isn't supported by the command bar yet." };
  const r = def.resolve(intent, ctx);
  if ("error" in r) return r;
  // Attach the spoken confirmation centrally so each resolve body stays effect-focused: the English
  // `speak` string, and a language-neutral `spoken` descriptor for the localized voice channel.
  const spoken = spokenActionFor(intent, r);
  return { ...r, speak: def.speak(intent), ...(spoken ? { spoken } : {}) };
}

/**
 * One close resolution for a single node in a fanned-out collective close. Carries a `group` so a batch
 * of these collapses into one counted phrase ("Closing 3 browsers") via {@link summarizeResolutions},
 * grouped by node kind so a mixed selection reads "Closing 2 browsers and 1 terminal".
 */
function closeResolutionFor(ref: CanvasNodeRef, destructive: boolean): NlResolution {
  const noun = kindNoun(ref.kind);
  return {
    effect: { kind: "command", command: { kind: "close-node", nodeId: ref.id } },
    destructive,
    summary: `Close ${ref.name}`,
    speak: `Closing ${ref.name}`,
    spoken: { kind: "close", target: ref.name },
    group: { verb: "Closing", noun },
  };
}

/**
 * Closing this many nodes at once (or more) asks for one confirmation first — blast-radius, not verb,
 * decides destructiveness (a single named close stays immediate). See plan §Slice 5.
 */
const COLLECTIVE_CLOSE_CONFIRM_MIN = 3;

/** A node a resolution will create, predicted so later in-batch intents can target it by name. */
function predictedNodeRef(effect: NlEffect, index: number): CanvasNodeRef | null {
  if (effect.kind !== "command" || effect.command.kind !== "create-agent") return null;
  const name = effect.command.definition.name?.trim();
  if (!name) return null;
  return { id: batchNodeId(index), kind: "agent", name };
}

/**
 * Resolves a LIST of intents into ordered effects. Intents resolve in order against a working canvas
 * index that GROWS as create-intents are planned — so a compound request like "open three claude and
 * focus Iris" sees the just-spawned Iris (its auto-name is deterministic, computed at resolve time)
 * and targets it via a {@link batchNodeId} placeholder the executor rebinds to the real id. Still
 * fails atomically on a genuinely unresolvable name so the bar never applies a half-understood request.
 */
/** Compose the spoken/visible disambiguation prompt from the candidate labels. */
function buildClarifyQuestion(seed: NlClarifySeed): string {
  const labels = seed.candidates.map((c) => c.label);
  const list =
    labels.length <= 1
      ? labels.join("")
      : labels.length === 2
        ? `${labels[0]} or ${labels[1]}`
        : `${labels.slice(0, -1).join(", ")}, or ${labels[labels.length - 1]}`;
  return `Which one — ${list}?`;
}

export function resolveNlIntents(intents: NlCanvasIntent[], ctx: NlCommandContext): NlResolution[] | NlClarifyError {
  if (intents.length === 0) return { error: "Nothing to do." };
  const resolutions: NlResolution[] = [];
  const working: CanvasNodeRef[] = [...ctx.nodeRefs];
  for (const intent of intents) {
    const stepCtx: NlCommandContext = {
      roster: ctx.roster,
      nodeRefs: working,
      selectedNodeIds: ctx.selectedNodeIds,
      lastMentionedIds: ctx.lastMentionedIds,
      namePool: ctx.namePool,
      projects: ctx.projects,
      activeProjectId: ctx.activeProjectId,
      previousProjectId: ctx.previousProjectId,
    };
    // A collective close ("close all browsers" / "close these") fans out into one close-node effect
    // per matched node, so the batch's grouped feedback reads "Closing 3 browsers" and the single
    // per-batch destructive confirmation still gates the whole set. Resolved here (not in the
    // single-effect intent resolver) because it is inherently multi-effect.
    if (intent.action === "close" && isCollectiveTarget(intent.target)) {
      const res = resolveNodesByTarget(normalizeNlTarget(intent.target), stepCtx);
      if (!res.ok) return { error: res.error };
      const destructive = res.refs.length >= COLLECTIVE_CLOSE_CONFIRM_MIN;
      for (const ref of res.refs) resolutions.push(closeResolutionFor(ref, destructive));
      continue;
    }
    const r = resolveNlIntent(intent, stepCtx);
    if ("error" in r) {
      // A single ambiguous target becomes a clarification (Option C): carry the candidates + the
      // pending intent so the bar can ask and re-run on the user's pick. Multi-intent batches keep a
      // plain error (disambiguating one step of many is not worth the interaction).
      if (r.clarify && intents.length === 1) {
        return { error: r.error, clarify: { ...r.clarify, question: buildClarifyQuestion(r.clarify), intents } };
      }
      return { error: r.error };
    }
    const predicted = predictedNodeRef(r.effect, resolutions.length);
    resolutions.push(r);
    if (predicted) working.push(predicted);
  }
  return resolutions;
}
