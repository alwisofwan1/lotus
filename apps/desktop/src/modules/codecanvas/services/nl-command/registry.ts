import { frameIntentDefs } from "../canvas-nl-frames";
import { str } from "./args";
import { candidatesOf, nameError } from "./errors";
import { resolveNodeByName } from "./name-resolution";
import type { IntentDef } from "./types";
import { makeLeadIntent, dispatchIntent, sayToAgentIntent, snapshotBrowserIntent, spawnAgentIntent } from "./intents/agents";
import { navigateBrowserIntent, openBrowserIntent } from "./intents/browser";
import { drawDiagramIntent } from "./intents/diagram";
import { arrangeIntent, closeAllIntent, closeIntent, createNodeIntent, focusIntent, recoverIntent, runTaskIntent } from "./intents/nodes";
import { closeProjectIntent, newProjectIntent, openPageIntent, switchProjectIntent } from "./intents/projects";

// ─── Intent Registry ──────────────────────────────────────────────────────────
//
// One declarative entry per intent — the single source of truth that feeds THREE consumers:
//   • the haiku prompt schema (text/STT)         → IntentDef.promptSchema
//   • realtime tool definitions (STS/voice)      → IntentDef.toolParams
//   • parse-time validation + resolution         → IntentDef.parse / IntentDef.resolve
// Adding an intent = adding one entry here; no more editing three parallel switches by hand.
// Voice (STT/STS) only changes how an utterance becomes intents — this contract stays put.
//
// Each entry lives with its domain under ./intents/; this list fixes their ORDER, which the prompt text,
// the realtime tool list and the output JSON schema all follow.

export const INTENT_REGISTRY: readonly IntentDef[] = [
  createNodeIntent,
  arrangeIntent,
  focusIntent,
  dispatchIntent,
  snapshotBrowserIntent,
  sayToAgentIntent,
  closeIntent,
  closeAllIntent,
  spawnAgentIntent,
  drawDiagramIntent,
  runTaskIntent,
  openBrowserIntent,
  navigateBrowserIntent,
  recoverIntent,
  makeLeadIntent,
  ...frameIntentDefs({ str, resolveNodeByName, nameError, candidatesOf }),
  switchProjectIntent,
  openPageIntent,
  newProjectIntent,
  closeProjectIntent,
];

/** Registry lookup by action name — used by the parser and resolver. */
export const intentByName: ReadonlyMap<string, IntentDef> = new Map(INTENT_REGISTRY.map((d) => [d.name, d]));
