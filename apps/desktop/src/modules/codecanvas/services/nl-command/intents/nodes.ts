import { CANVAS_CREATE_NODE_KINDS, type CanvasCommand, type CanvasCreateNodeKind } from "../../commands/canvas-command";
import type { TaskDispatchMode } from "../../../types/canvas";
import { str } from "../args";
import { candidatesOf, nameError } from "../errors";
import { resolveNodeByName } from "../name-resolution";
import { describeCloseTarget, normalizeNlTarget, parseNlTargetArg, resolveNodesByTarget } from "../targets";
import type { IntentDef } from "../types";

/** Canvas-node intents: create, arrange, focus, close, close_all, run_task, recover. */

const NODE_KINDS = new Set<string>(CANVAS_CREATE_NODE_KINDS);

export const createNodeIntent: IntentDef = {
  name: "create_node",
  description: "Create a new node on the canvas (terminal, note, plan, task, etc.).",
  destructive: false,
  speak: (i) => (i.action === "create_node" ? `Creating a ${i.nodeType} node` : ""),
  promptSchema: (ctx) =>
    `{"action":"create_node","nodeType":<one of: ${ctx.nodeKinds.join(", ")}>,"content":<optional initial text, e.g. a note's body>}`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      nodeType: { type: "string", enum: [...ctx.nodeKinds], description: "Kind of node to create." },
      content: { type: "string", description: "Optional initial text (e.g. a note's body)." },
    },
    required: ["nodeType"],
  }),
  parse: (raw) => {
    const nodeType = str(raw.nodeType);
    if (!nodeType || !NODE_KINDS.has(nodeType)) return { error: `Unknown node type "${String(raw.nodeType)}".` };
    const content = str(raw.content);
    return { action: "create_node", nodeType: nodeType as CanvasCreateNodeKind, ...(content ? { content } : {}) };
  },
  resolve: (intent) => {
    if (intent.action !== "create_node") return { error: "intent mismatch" };
    return {
      effect: { kind: "command", command: { kind: "create-node", nodeType: intent.nodeType, content: intent.content, focus: true } },
      destructive: false,
      summary: `Create a ${intent.nodeType} node`,
    };
  },
};

export const arrangeIntent: IntentDef = {
  name: "arrange",
  description: "Auto-layout / tidy up the whole canvas.",
  destructive: false,
  speak: () => "Arranging the canvas",
  promptSchema: () => `{"action":"arrange"}  (auto-layout / tidy up the whole canvas)`,
  toolParams: () => ({ type: "object", properties: {} }),
  parse: () => ({ action: "arrange" }),
  resolve: () => ({ effect: { kind: "command", command: { kind: "arrange-layout" } }, destructive: false, summary: "Arrange the canvas" }),
};

export const focusIntent: IntentDef = {
  name: "focus",
  description: "Select and focus a node by its name (any node, not just agents).",
  destructive: false,
  speak: (i) => (i.action === "focus" ? `Focusing ${i.target}` : ""),
  promptSchema: () => `{"action":"focus","target":<node name>}`,
  toolParams: () => ({
    type: "object",
    properties: { target: { type: "string", description: "Name of the node to focus." } },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    if (!target) return { error: "Which node should I focus?" };
    return { action: "focus", target };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "focus") return { error: "intent mismatch" };
    const r = resolveNodeByName(intent.target, ctx.nodeRefs);
    if (!r.ok) return nameError(intent.target, r.reason, "node", candidatesOf(r));
    return { effect: { kind: "command", command: { kind: "focus-node", nodeId: r.id } }, destructive: false, summary: `Focus ${r.ref.name}` };
  },
};

export const closeIntent: IntentDef = {
  name: "close",
  description:
    'Close/delete node(s). Target ONE node by name, or a COLLECTIVE: {"kind":"byType","nodeType":"browser","quantifier":"all"} for "close all browsers" / "tutup semua browser", quantifier "count" with a count for "close 2 browsers", {"kind":"selection"} for "close these". A single close applies immediately; a large collective is confirmed first.',
  destructive: false,
  speak: (i) => (i.action === "close" ? `Closing ${describeCloseTarget(i.target)}` : ""),
  promptSchema: (ctx) =>
    `{"action":"close","target":<a node name (string), OR {"kind":"byType","nodeType":<one of: ${ctx.nodeKinds.join(", ")}>,"quantifier":"all"|"count","count":<n if count>}, OR {"kind":"selection"}>}  (use byType for collectives like "close all browsers" / "tutup semua browser")`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      target: {
        description: 'A node name (string) for a single node, or a collective filter object.',
        anyOf: [
          { type: "string", description: "Exact/partial node name for a single node." },
          {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["byType", "selection"] },
              nodeType: { type: "string", enum: [...ctx.nodeKinds, "browser", "terminal", "agent"] },
              quantifier: { type: "string", enum: ["all", "count"] },
              count: { type: "number" },
            },
            required: ["kind"],
          },
        ],
      },
    },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = parseNlTargetArg(raw.target);
    if (!target) return { error: "Which node should I close?" };
    return { action: "close", target };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "close") return { error: "intent mismatch" };
    const target = normalizeNlTarget(intent.target);
    if (target.kind === "byName") {
      const r = resolveNodeByName(target.name, ctx.nodeRefs);
      if (!r.ok) return nameError(target.name, r.reason, "node", candidatesOf(r));
      return { effect: { kind: "command", command: { kind: "close-node", nodeId: r.id } }, destructive: false, summary: `Close ${target.name}` };
    }
    // A collective is fanned out into one close per node by resolveNlIntents; if this single-effect
    // path is reached directly, close the first match so it never crashes or silently no-ops.
    const res = resolveNodesByTarget(target, ctx);
    if (!res.ok) return { error: res.error };
    const ref = res.refs[0];
    return { effect: { kind: "command", command: { kind: "close-node", nodeId: ref.id } }, destructive: false, summary: `Close ${ref.name}` };
  },
};

export const closeAllIntent: IntentDef = {
  name: "close_all",
  description: 'Close EVERY node on the canvas ("close all", "close everything", "clear the canvas"). Confirmed first (closes everything).',
  destructive: true,
  speak: () => "Closing everything",
  promptSchema: () => `{"action":"close_all"}`,
  toolParams: () => ({ type: "object", properties: {}, required: [] }),
  parse: () => ({ action: "close_all" }),
  resolve: (intent) => {
    if (intent.action !== "close_all") return { error: "intent mismatch" };
    return { effect: { kind: "command", command: { kind: "close-all-nodes" } }, destructive: true, summary: "Close everything" };
  },
};

export const runTaskIntent: IntentDef = {
  name: "run_task",
  description: "Dispatch an existing task node to agent(s), found by the task's name.",
  destructive: false,
  speak: (i) =>
    i.action === "run_task" ? `Running task ${i.target}${i.mode === "team" ? " with the team" : ""}` : "",
  promptSchema: () => `{"action":"run_task","target":<task name>,"mode":<"single" (default) | "team">}`,
  toolParams: () => ({
    type: "object",
    properties: {
      target: { type: "string", description: "Name of the task node to run." },
      mode: { type: "string", enum: ["single", "team"], description: 'single = one agent (default); team = the engineering team.' },
    },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    if (!target) return { error: "Which task should I run?" };
    const mode: TaskDispatchMode = str(raw.mode)?.toLowerCase() === "team" ? "team" : "single";
    return { action: "run_task", target, mode };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "run_task") return { error: "intent mismatch" };
    const r = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: "task" });
    if (!r.ok) return nameError(intent.target, r.reason, "task", candidatesOf(r));
    return {
      effect: { kind: "command", command: { kind: "dispatch-task", nodeId: r.id, mode: intent.mode } },
      destructive: false,
      summary: `Run task "${intent.target}" (${intent.mode})`,
    };
  },
};

export const recoverIntent: IntentDef = {
  name: "recover",
  description: "Reconnect a disconnected terminal or browser node by name.",
  destructive: false,
  speak: (i) => (i.action === "recover" ? `Recovering ${i.target}` : ""),
  promptSchema: () => `{"action":"recover","target":<terminal or browser name>}`,
  toolParams: () => ({
    type: "object",
    properties: { target: { type: "string", description: "Name of the terminal or browser to recover." } },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    if (!target) return { error: "Which terminal or browser should I recover?" };
    return { action: "recover", target };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "recover") return { error: "intent mismatch" };
    const r = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: ["terminal", "browser"] });
    if (!r.ok) return nameError(intent.target, r.reason, "terminal or browser", candidatesOf(r));
    const command: CanvasCommand =
      r.ref.kind === "browser"
        ? { kind: "recover-browser", nodeId: r.id }
        : { kind: "recover-terminal", nodeId: r.id };
    return { effect: { kind: "command", command }, destructive: false, summary: `Recover ${intent.target}` };
  },
};
