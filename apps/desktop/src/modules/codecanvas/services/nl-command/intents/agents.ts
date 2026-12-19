import type { AgentRunnerType } from "@/lib/agent-runtime";
import { buildSpawnFirstAgentDefinition } from "../../spawn-first-agent";
import { fuzzyMatchName, resolveRunnerAlias } from "../../runner-fuzzy";
import { str } from "../args";
import { candidatesOf, nameError } from "../errors";
import { resolveAgentByName } from "../name-resolution";
import { MAX_NL_SPAWN_COUNT, NL_RUNNERS, NL_RUNNER_SET, asRunnerOrCustom, parseNlSpawnCount, runnerLabel } from "../runners";
import type { IntentDef } from "../types";

/** Live-agent intents: dispatch, snapshot_browser, say_to_agent, spawn_agent, make_lead. */

/**
 * Brief typed into a live agent's terminal when the user promotes it to lead (`make_lead`). It turns
 * that agent into the fleet orchestrator (the CNVS "Chase" pattern): plan/grill first, then coordinate
 * the other live agents via the `lotus_*` fleet tools. Only Claude-family agents have these tools
 * (they ride the global `~/.claude.json` MCP), so the lead should be a Claude agent.
 */
const ORCHESTRATOR_BRIEF = [
  "You are now the LEAD ORCHESTRATOR for the agents on this canvas. Coordinate the fleet using your",
  "lotus_* tools — delegate the implementation, don't do it all yourself.",
  "",
  "1. Run a short planning/grilling pass with me first: restate the goal, surface risks and unknowns,",
  "   and ask the questions you need before fanning work out.",
  "2. lotus_list_fleet — see which agents already exist before spawning more.",
  "3. Break the work into independent units. For each, either dispatch to an existing agent or",
  "   lotus_spawn_cell with an initialPrompt so the worker boots already working. Pick the runner per task.",
  "4. lotus_dispatch_to_cell with a structured task/goal/doneWhen envelope (not raw text).",
  "5. lotus_gather_results over the worker pane ids to collect every result in one call.",
  "6. Synthesize and report back to me. Spawn workers in parallel when their tasks are independent.",
].join("\n");

/** Brief handed to an agent by the `snapshot_browser` intent. The agent snapshots ITS OWN paired
 *  browser node (1:1 terminal↔browser), reads the returned screenshot image, and describes it. */
const BROWSER_SNAPSHOT_BRIEF = [
  "Take a snapshot of your canvas browser node now: call lotus_browser_snapshot.",
  "The result includes a line \"📸 Screenshot saved to: <path>\" — read that image file and describe",
  "what is visible on the page (title, key text, buttons/links). Report back concisely.",
].join(" ");

export const dispatchIntent: IntentDef = {
  name: "dispatch",
  description:
    "Send a message to a live agent by name — a task, an instruction, OR a question. A message addressed to an agent (e.g. \"Rowan, …\" or \"ask Sage …\"), including a plain question, is ALWAYS a dispatch — never an error. The agent's terminal is the chat.",
  destructive: false,
  speak: (i) => (i.action === "dispatch" ? `Dispatching to ${i.target}` : ""),
  promptSchema: () => `{"action":"dispatch","target":<agent name>,"task":<the full message to the agent, verbatim>}`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      target: {
        type: "string",
        description: `Visible name of the live agent to dispatch to. Prefer visible names over runner labels.${ctx.agentTargetHints?.length ? ` Current agents: ${ctx.agentTargetHints.join("; ")}.` : ""}`,
      },
      task: { type: "string", description: "The full message for the agent — a task to do or a question to answer, copied verbatim." },
    },
    required: ["target", "task"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    const task = str(raw.task);
    if (!target) return { error: "Which agent should I dispatch to?" };
    if (!task) return { error: "What task should I dispatch?" };
    return { action: "dispatch", target, task };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "dispatch") return { error: "intent mismatch" };
    const r = resolveAgentByName(intent.target, ctx.roster);
    if (!r.ok) return nameError(intent.target, r.reason, "agent", candidatesOf(r));
    const agent = ctx.roster.find((candidate) => candidate.id === r.id);
    return { effect: { kind: "dispatch", agentId: r.id, text: intent.task }, destructive: false, summary: `Dispatch to ${agent?.name ?? intent.target}` };
  },
};

export const snapshotBrowserIntent: IntentDef = {
  name: "snapshot_browser",
  description:
    "Capture a visual snapshot of a canvas browser node: ask a live agent to run lotus_browser_snapshot, read the screenshot image, and describe the page. Use for 'snapshot the browser' / 'ambil snapshot halaman'. Dispatches to the named agent, or the only live agent if unspecified.",
  destructive: false,
  speak: (i) => (i.action === "snapshot_browser" ? "Taking a browser snapshot" : ""),
  promptSchema: () => `{"action":"snapshot_browser","target":<optional live agent name to run it>}`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      target: {
        type: "string",
        description: `Optional visible name of the live agent whose browser to snapshot.${ctx.agentTargetHints?.length ? ` Current agents: ${ctx.agentTargetHints.join("; ")}.` : ""}`,
      },
    },
  }),
  parse: (raw) => {
    const target = str(raw.target);
    return { action: "snapshot_browser", ...(target ? { target } : {}) };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "snapshot_browser") return { error: "intent mismatch" };
    // The agent snapshots ITS OWN paired browser (1:1 terminal↔browser), so we only pick the agent.
    let agentId: string;
    let agentName: string;
    if (intent.target) {
      const r = resolveAgentByName(intent.target, ctx.roster);
      if (!r.ok) return nameError(intent.target, r.reason, "agent", candidatesOf(r));
      agentId = r.id;
      agentName = ctx.roster.find((candidate) => candidate.id === r.id)?.name ?? intent.target;
    } else if (ctx.roster.length === 1) {
      agentId = ctx.roster[0].id;
      agentName = ctx.roster[0].name;
    } else if (ctx.roster.length === 0) {
      return {
        error:
          "No live agent to take the snapshot — spawn an agent first, or use the Screenshot button on the browser node.",
      };
    } else {
      return { error: 'Which agent should take the snapshot? Name it, e.g. "snapshot the browser with Atlas".' };
    }
    return {
      effect: { kind: "dispatch", agentId, text: BROWSER_SNAPSHOT_BRIEF },
      destructive: false,
      summary: `Snapshot the browser via ${agentName}`,
    };
  },
};

export const sayToAgentIntent: IntentDef = {
  name: "say_to_agent",
  description:
    "Send an exact short conversational message to a live agent. Use this for greetings like 'say hello to Codex'; do not turn it into a task brief.",
  destructive: false,
  speak: (i) => (i.action === "say_to_agent" ? `Saying that to ${i.target}` : ""),
  promptSchema: () => `{"action":"say_to_agent","target":<agent name>,"message":<exact short message to send>}`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      target: {
        type: "string",
        description: `Visible name of the live agent to talk to. Prefer visible names over runner labels.${ctx.agentTargetHints?.length ? ` Current agents: ${ctx.agentTargetHints.join("; ")}.` : ""}`,
      },
      message: { type: "string", description: "Exact short conversational message to send, not an instruction wrapper." },
    },
    required: ["target", "message"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    const message = str(raw.message);
    if (!target) return { error: "Which agent should I talk to?" };
    if (!message) return { error: "What should I say?" };
    return { action: "say_to_agent", target, message };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "say_to_agent") return { error: "intent mismatch" };
    const r = resolveAgentByName(intent.target, ctx.roster);
    if (!r.ok) return nameError(intent.target, r.reason, "agent", candidatesOf(r));
    const agent = ctx.roster.find((candidate) => candidate.id === r.id);
    return { effect: { kind: "dispatch", agentId: r.id, text: intent.message }, destructive: false, summary: `Say to ${agent?.name ?? intent.target}` };
  },
};

export const spawnAgentIntent: IntentDef = {
  name: "spawn_agent",
  description: "Launch one or more auto-named live agents for a CLI runner (claude, codex, cursor, …), optionally briefed with a first task.",
  destructive: false,
  // Pretty label, matching the grouped-batch phrasing ("a Codex agent", never "a codex agent").
  speak: (i) =>
    i.action === "spawn_agent"
      ? i.brief
        ? `Spawning a ${runnerLabel(i.runner ?? "claude")} agent to ${i.brief}`
        : `Spawning a ${runnerLabel(i.runner ?? "claude")} agent`
      : "",
  promptSchema: () => {
    return `{"action":"spawn_agent","runner":<one of: ${NL_RUNNERS.join(", ")} — default claude>,"count":<optional integer 1-${MAX_NL_SPAWN_COUNT}, default 1>,"model":<optional model id, e.g. "opus" or "claude-opus-5-5">,"brief":<optional first task to start every agent in this group on>}  (for mixed runners, emit one counted spawn_agent intent per runner group)`;
  },
  toolParams: () => ({
    type: "object",
    properties: {
      runner: {
        type: "string",
        enum: [...NL_RUNNERS],
        description: "Which runner/CLI to launch. Defaults to claude.",
      },
      model: { type: "string", description: 'Optional model id to pin (e.g. "opus"). Claude-family runners only; others use the CLI default.' },
      brief: { type: "string", description: "Optional first task the agent starts on once live." },
      count: {
        type: "integer",
        minimum: 1,
        maximum: MAX_NL_SPAWN_COUNT,
        description: "How many agents of this runner to launch. Defaults to 1.",
      },
    },
  }),
  parse: (raw) => {
    const count = parseNlSpawnCount(raw.count);
    if (typeof count === "object") return count;
    const brief = str(raw.brief);
    const model = str(raw.model);
    const { runner, runnerLabel } = asRunnerOrCustom(raw.runner);
    return {
      action: "spawn_agent",
      runner,
      ...(runnerLabel ? { runnerLabel } : {}),
      ...(brief ? { brief } : {}),
      ...(model ? { model } : {}),
    };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "spawn_agent") return { error: "intent mismatch" };
    const takenNames = ctx.nodeRefs.filter((r) => r.kind === "agent").map((r) => r.name);

    // A non-native token: spoken alias → fuzzy native → claude, so a planner typo never dead-ends a spawn.
    let runner: AgentRunnerType = intent.runner;
    const runnerCommand = intent.runnerCommand;
    let displayLabel: string = intent.runnerLabel ?? intent.runner;
    if (runner === "custom" && !runnerCommand) {
      const label = intent.runnerLabel ?? "";
      const alias = resolveRunnerAlias(label);
      const native = alias && NL_RUNNER_SET.has(alias) ? alias : fuzzyMatchName(label, [...NL_RUNNERS]);
      runner = (native as AgentRunnerType) ?? "claude";
      displayLabel = native ?? "claude";
    }

    const definition = buildSpawnFirstAgentDefinition(runner, takenNames, {
      ...(runnerCommand ? { runnerCommand } : {}),
      ...(intent.model ? { model: intent.model } : {}),
      ...(ctx.namePool ? { pool: ctx.namePool } : {}),
    });
    return {
      effect: {
        kind: "command",
        command: {
          kind: "create-agent",
          definition,
          ...(intent.brief ? { brief: intent.brief } : {}),
          focus: true,
        },
      },
      destructive: false,
      summary: `Spawn a ${displayLabel}${intent.model ? ` (${intent.model})` : ""} agent${intent.brief ? ` to: ${intent.brief}` : ""}`,
      // Aggregate multi-spawn batches into one phrase per runner (grouped by runner label).
      group: { verb: "Spawning", noun: `${runnerLabel(displayLabel)} agent` },
    };
  },
};

export const makeLeadIntent: IntentDef = {
  name: "make_lead",
  description:
    "Promote a live agent to lead orchestrator: it plans/grills, then coordinates the other agents " +
    "via the lotus_* fleet tools. Best on a Claude agent (only Claude has the fleet tools).",
  destructive: false,
  speak: (i) => (i.action === "make_lead" ? `Making ${i.target} the lead` : ""),
  promptSchema: () => `{"action":"make_lead","target":<live agent name to promote to lead orchestrator>}`,
  toolParams: () => ({
    type: "object",
    properties: { target: { type: "string", description: "Name of the live agent to make the lead orchestrator." } },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    if (!target) return { error: "Which agent should I make the lead?" };
    return { action: "make_lead", target };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "make_lead") return { error: "intent mismatch" };
    const r = resolveAgentByName(intent.target, ctx.roster);
    if (!r.ok) return nameError(intent.target, r.reason, "agent", candidatesOf(r));
    return {
      effect: { kind: "dispatch", agentId: r.id, text: ORCHESTRATOR_BRIEF },
      destructive: false,
      summary: `Make ${intent.target} the lead orchestrator`,
    };
  },
};
