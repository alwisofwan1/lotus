import type { CanvasCommand, CanvasCreateNodeKind } from "../commands/canvas-command";
import type { DiagramGraph } from "../agent-draw/diagram-layout";
import type { AgentStatusSnapshot } from "../agent-status-registry";
import type { AgentRunnerType } from "@/lib/agent-runtime";
import type { TaskDispatchMode } from "../../types/canvas";

/** Shared types of the NL Command Bar: targets, intents, effects, resolutions and the registry contract. */

export type AgentNameResolution =
  | { ok: true; id: string }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "ambiguous"; candidates: { id: string; name: string }[] };

/** A lightweight handle on any canvas node, for resolving NL targets by human name. */
export interface CanvasNodeRef {
  id: string;
  /** The ReactFlow node type ("agent" | "task" | "terminal" | "note" | "browser" | …). */
  kind: string;
  /** Human-facing name used for matching (agent name, task title, note's first line, …). */
  name: string;
  /** Secondary human handles for the same node, e.g. "Browser 1" and the current host. */
  aliases?: string[];
  /** The Frame this node belongs to, when it is in one (Frames, LOT2-129). */
  frameId?: string;
}

export type NodeNameResolution =
  | { ok: true; id: string; ref: CanvasNodeRef }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "ambiguous"; candidates: CanvasNodeRef[] };

/** A lightweight handle on an open canvas project, for resolving switch/close targets by human name. */
export interface CanvasProjectRef {
  id: string;
  /** Display name — the project alias, or the basename of its root directory. */
  name: string;
  /** Secondary handles (e.g. the folder basename when an alias is set, or a shortened form). */
  aliases?: string[];
}

/**
 * How an intent names the node(s) it acts on. A plain string is the legacy form (equivalent to
 * `{kind:"byName"}`) and stays accepted everywhere for back-compat; the discriminated union lets the
 * planner express *collectives* — "close all browsers" ({@link byType}, quantifier "all"), "close 2
 * browsers" (quantifier "count"), "close these" ({@link selection}), or "close them" (`lastMentioned`,
 * resolved from short-term dialogue state — see Slice 4). Returning a FILTER instead of a raw string is
 * what fixes "close semua browser" being read as a node literally named "semua browser".
 */
export type NlTarget =
  | { kind: "byName"; name: string }
  | { kind: "byType"; nodeType: string; quantifier: "all" | "count"; count?: number }
  | { kind: "selection" }
  | { kind: "lastMentioned" };

export type NodesResolution = { ok: true; refs: CanvasNodeRef[] } | { ok: false; error: string };

/** The structured intent the NL planner emits (Tier 1 + 1.5). */
export type NlCanvasIntent =
  | { action: "create_node"; nodeType: CanvasCreateNodeKind; content?: string }
  | { action: "arrange" }
  | { action: "focus"; target: string }
  | { action: "dispatch"; target: string; task: string }
  | { action: "say_to_agent"; target: string; message: string }
  | { action: "close"; target: string | NlTarget }
  | { action: "close_all" }
  | { action: "spawn_agent"; runner: AgentRunnerType; brief?: string; model?: string; runnerCommand?: string; runnerLabel?: string }
  | { action: "run_task"; target: string; mode: TaskDispatchMode }
  | { action: "open_browser"; url?: string; target?: string }
  | { action: "navigate_browser"; url: string; target?: string }
  | { action: "snapshot_browser"; target?: string }
  | { action: "recover"; target: string }
  | { action: "make_lead"; target: string }
  | { action: "switch_project"; target: string }
  | { action: "open_page"; page: AppPage }
  | { action: "new_project" }
  | { action: "close_project"; target?: string }
  | { action: "create_frame"; title?: string; members: string[] }
  | { action: "move_to_frame"; targets: string[]; frame?: string; frameIndex?: number }
  | { action: "leave_frame"; targets: string[]; frame?: string; frameIndex?: number }
  | { action: "go_to_frame"; frame?: string; frameIndex?: number }
  | { action: "draw_diagram"; topic: string; graph: DiagramGraph; diagramType?: string; direction?: "TB" | "LR" };

/** An app-level page the command bar can navigate to (not a canvas node). */
export type AppPage = "settings" | "canvases";

/**
 * An APP-level effect — switching the active project or navigating a page. Distinct from a
 * {@link CanvasCommand} (which mutates the current canvas): these change *which* canvas/page is in
 * view. Executed by the command bar's app executor, which maps each to the host's docked callbacks.
 */
export type AppCommand =
  | { type: "switch-project"; projectId: string }
  | { type: "open-page"; page: AppPage }
  | { type: "new-project" }
  | { type: "close-project"; projectId?: string };

/** What the bar actually executes: a command-center command, a dispatch to a live agent, or an
 *  app-level navigation (switch project / open a page). */
export type NlEffect =
  | { kind: "command"; command: CanvasCommand }
  | { kind: "dispatch"; agentId: string; text: string }
  | { kind: "app"; command: AppCommand };

/**
 * Language-neutral descriptor of what a resolution will do, for the SPOKEN channel only. `speak`
 * (below) is the canonical English phrasing; this lets the voice layer render a natural, native
 * confirmation in the user's language (id/ja) without the registry carrying per-language strings —
 * see `services/voice/localize-confirmation.ts`. Kept structured (not a string) so grouping and
 * grammar are the localizer's job, one place, per language.
 */
export type SpokenAction =
  | { kind: "spawn"; runner: string } // runner = display label, e.g. "Claude" / "Codex" / a custom name
  | { kind: "create"; nodeType: string }
  | { kind: "arrange" }
  | { kind: "focus"; target: string }
  | { kind: "dispatch"; target: string }
  | { kind: "say_to_agent"; target: string }
  | { kind: "close"; target: string }
  | { kind: "close_all" }
  | { kind: "run_task"; target: string; team: boolean }
  | { kind: "open_browser"; target?: string }
  | { kind: "navigate_browser"; target: string; url: string }
  | { kind: "recover"; target: string }
  | { kind: "make_lead"; target: string }
  | { kind: "switch_project"; target: string }
  | { kind: "open_page"; page: AppPage }
  | { kind: "new_project" }
  | { kind: "close_project"; target?: string };

export interface NlResolution {
  effect: NlEffect;
  /** Destructive effects (close/delete) require explicit confirmation before applying. */
  destructive: boolean;
  /** A human-readable trace line, shown so the user sees what the bar is doing. */
  summary: string;
  /**
   * Short spoken confirmation for the voice feedback channel (TTS/STS), e.g. "Spawning a codex
   * agent". Distinct from `summary` (the visual trace) so the audio layer never has to reach back
   * into resolve logic — see `src/modules/codecanvas/services/voice/`. Composed centrally by
   * {@link resolveNlIntent} from each intent's {@link IntentDef.speak}.
   */
  speak: string;
  /** Structured, language-neutral description of the action for the localized voice channel
   *  (`services/voice/localize-confirmation.ts`). Attached centrally by {@link resolveNlIntent}. */
  spoken?: SpokenAction;
  /**
   * Optional aggregation hint so a batch of like effects collapses into ONE counted phrase instead of
   * repeating per item — e.g. "spawn 3 codex and 2 claude" → "Spawning 3 Codex agents and 2 Claude
   * agents" (not five separate lines). `verb` is the gerund shown once; `noun` is the SINGULAR thing
   * counted (pluralized by appending "s"). See {@link summarizeResolutions}.
   */
  group?: { verb: string; noun: string };
}

export interface NlCommandContext {
  /** Live agent roster (id + name + status) — the pool for dispatch (running sessions only). */
  roster: AgentStatusSnapshot[];
  /** Every canvas node indexed by name — the pool for focus/close (any node, not just live agents). */
  nodeRefs: CanvasNodeRef[];
  /** Currently-selected ReactFlow nodes, used for deictic commands like "navigate the browser". */
  selectedNodeIds?: readonly string[];
  /**
   * Node ids the previous turn(s) touched and that are still alive — the referents for a
   * `lastMentioned` target ("close them" / "tutup yang tadi"). Pre-computed by the caller from
   * dialogue state (see `canvas-nl-dialogue-state.ts`) so this service stays pure.
   */
  lastMentionedIds?: readonly string[];
  /**
   * Locale-resolved auto-name roster for spawned agents (voice-friendly handles). Injected by the
   * caller so this service stays pure/testable; omitted = the universal default pool.
   */
  namePool?: readonly string[];
  /** Open canvas projects — the pool for `switch_project` / `close_project` name matching. */
  projects?: CanvasProjectRef[];
  /**
   * Id of the currently-active project. Lets `close_project` default to closing the active one, and
   * `switch_project` recognize a request to switch to the project already in view.
   */
  activeProjectId?: string;
  /**
   * Id of the project to return to for an anaphoric switch ("go back", "proyek tadi") — the
   * most-recently-opened project other than the active one. Pre-computed by the caller (from
   * `buildRecentProjects`) so this service stays pure.
   */
  previousProjectId?: string;
}

/** A disambiguation the bar can ask about when a target matched multiple nodes (Option C, ADR-0034). */
export interface ClarifyCandidate {
  id: string;
  label: string;
}
/** What a resolver knows at the ambiguity point; the runner enriches it with the pending intents. */
export interface NlClarifySeed {
  ambiguousName: string;
  candidates: ClarifyCandidate[];
}
/** The full clarification surfaced to the bar: a question + candidates + the intents to re-run on pick. */
export interface NlClarification extends NlClarifySeed {
  question: string;
  intents: NlCanvasIntent[];
}
/** An actionable error, optionally carrying a clarification seed (present only for ambiguous targets). */
export type NlErrorResult = { error: string; clarify?: NlClarifySeed };
/** The batch-level error: like {@link NlErrorResult} but its clarify is fully enriched (question + intents). */
export type NlClarifyError = { error: string; clarify?: NlClarification };

/** Dynamic context the prompt/tool schemas need (live enums vary per canvas). */
export interface IntentParamCtx {
  nodeKinds: readonly CanvasCreateNodeKind[];
  agentNames: string[];
  /** Voice/tool target hints for live agents, e.g. "Bima (Claude 3 / Cloud three)". */
  agentTargetHints?: string[];
  /** Whether a browser node exists; realtime voice hides browser navigation until this is true. */
  hasBrowserNodes?: boolean;
  /** Whether the user is answering a pending target clarification; exposes choose_target. */
  hasPendingClarification?: boolean;
  /** Open project names — surfaced in switch_project's target enum so the planner grounds on them. */
  projectNames?: string[];
  /** Whether project-scoped canvas memory is available; gates the voice remember/recall tools. */
  hasProjectMemory?: boolean;
}

export interface IntentDef {
  /** The `action` discriminant, also the STS tool name. */
  name: NlCanvasIntent["action"];
  /** Human description — used as the STS tool description. */
  description: string;
  /** Whether this effect needs explicit (visual or spoken) confirmation before applying. */
  destructive: boolean;
  /** One JSON-schema line for the haiku prompt (text/STT). May embed live enums from ctx. */
  promptSchema: (ctx: IntentParamCtx) => string;
  /** JSON-schema params for realtime tool-calling (STS). Mirrors promptSchema, machine-readable. */
  toolParams: (ctx: IntentParamCtx) => Record<string, unknown>;
  /** Validate raw model/tool args into a typed intent for this action, or an actionable error. */
  parse: (raw: Record<string, unknown>) => NlCanvasIntent | { error: string };
  /**
   * Resolve the typed intent to an executable effect, or an actionable error. Returns the resolution
   * WITHOUT `speak` — {@link resolveNlIntent} attaches it from {@link IntentDef.speak} so spoken
   * phrasing lives in one place per intent and resolve bodies stay focused on the effect.
   */
  resolve: (intent: NlCanvasIntent, ctx: NlCommandContext) => Omit<NlResolution, "speak"> | NlErrorResult;
  /** Short spoken confirmation for TTS/STS, e.g. "Spawning a codex agent". Audio-optimized phrasing. */
  speak: (intent: NlCanvasIntent) => string;
}
