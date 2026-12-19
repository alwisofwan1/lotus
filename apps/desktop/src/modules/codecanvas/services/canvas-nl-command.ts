/**
 * NL Command Bar core (Fase 1). Pure intent → effect resolution for the canvas command bar:
 * the Bridge parses natural language into a structured {@link NlCanvasIntent}; this maps it to an
 * effect the bar executes (a canvas command via the command center, or a dispatch to a live agent
 * via sendAgentMessage), classifies destructive actions for confirmation, and resolves agent
 * person-names to ids. Scope is Tier 1 (canvas manipulation) + Tier 1.5 (single-agent dispatch);
 * multi-step orchestration stays the Director's job (ADR-0022 / PLAN Fase 1).
 *
 * This file is a barrel: the code lives in ./nl-command/ (types, name resolution, the node index,
 * targets, runners, the intent registry and its ./intents/ groups, resolve, summarize).
 */

export type {
  AgentNameResolution,
  AppCommand,
  AppPage,
  CanvasNodeRef,
  CanvasProjectRef,
  ClarifyCandidate,
  IntentDef,
  IntentParamCtx,
  NlCanvasIntent,
  NlClarification,
  NlClarifyError,
  NlClarifySeed,
  NlCommandContext,
  NlEffect,
  NlErrorResult,
  NlResolution,
  NlTarget,
  NodeNameResolution,
  NodesResolution,
  SpokenAction,
} from "./nl-command/types";
export { resolveAgentByName, resolveNodeByName } from "./nl-command/name-resolution";
export { buildNodeIndex } from "./nl-command/node-index";
export { MAX_NL_SPAWN_COUNT, NL_RUNNERS, parseNlSpawnCount } from "./nl-command/runners";
export { INTENT_REGISTRY, intentByName } from "./nl-command/registry";
export { batchNodeId, batchNodeIndex, isBatchNodeId } from "./nl-command/batch-node-id";
export { resolveNlIntent, resolveNlIntents } from "./nl-command/resolve";
export { summarizeResolutions } from "./nl-command/summarize";
