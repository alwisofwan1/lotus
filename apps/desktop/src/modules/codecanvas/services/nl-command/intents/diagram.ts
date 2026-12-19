import type { DiagramGraph, DiagramNode, DiagramEdge } from "../../agent-draw/diagram-layout";
import { str } from "../args";
import type { IntentDef } from "../types";

const DIAGRAM_NODE_KINDS = new Set(["process", "decision", "terminator", "note"]);

/**
 * Validate/repair the graph the parser model emitted inline for a draw_diagram intent. Keeps only
 * well-formed nodes (id + label) and edges (both endpoints present), so a sloppy model response
 * still yields a drawable graph rather than throwing. Returns null when nothing usable survives.
 */
function parseDiagramGraph(value: unknown): DiagramGraph | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { nodes?: unknown; edges?: unknown };
  if (!Array.isArray(raw.nodes)) return null;
  const nodes: DiagramNode[] = [];
  const ids = new Set<string>();
  for (const n of raw.nodes) {
    if (!n || typeof n !== "object") continue;
    const id = str((n as { id?: unknown }).id);
    const label = str((n as { label?: unknown }).label);
    if (!id || ids.has(id)) continue;
    const kindRaw = str((n as { kind?: unknown }).kind);
    const kind = kindRaw && DIAGRAM_NODE_KINDS.has(kindRaw) ? (kindRaw as DiagramNode["kind"]) : undefined;
    ids.add(id);
    nodes.push({ id, label: label ?? id, ...(kind ? { kind } : {}) });
  }
  if (nodes.length === 0) return null;
  const edges: DiagramEdge[] = [];
  if (Array.isArray(raw.edges)) {
    for (const e of raw.edges) {
      if (!e || typeof e !== "object") continue;
      const from = str((e as { from?: unknown }).from);
      const to = str((e as { to?: unknown }).to);
      if (!from || !to) continue;
      const label = str((e as { label?: unknown }).label);
      edges.push({ from, to, ...(label ? { label } : {}) });
    }
  }
  return { nodes, edges };
}

export const drawDiagramIntent: IntentDef = {
  name: "draw_diagram",
  description:
    "Draw a flowchart/diagram DIRECTLY on the canvas. Use for ANY request to draw, sketch, chart, map out, or diagram something — e.g. 'create a flowchart about this project', 'diagram the auth flow', 'gambarkan alur login', 'sketch the architecture'. YOU must produce the diagram content inline as a graph: `nodes` (id, label, kind) and `edges` (from, to, optional label). The canvas lays it out and draws editable shapes — you do NOT compute coordinates. Model the request as best you can from what you know; keep it focused (roughly 4–12 nodes). " +
    "Make it a REAL flowchart, not a straight line: every `decision` node MUST have at least two outgoing edges, each with a short branch label (e.g. 'yes'/'no', 'valid'/'invalid'), and the branches should lead to different nodes (they may rejoin or loop back). Start with a `terminator` (Start) and end with a `terminator` (End).",
  destructive: false,
  speak: (i) => (i.action === "draw_diagram" ? `Drawing a diagram of ${i.topic}` : ""),
  promptSchema: () =>
    `{"action":"draw_diagram","topic":<short subject>,"direction":<"TB"|"LR">,"graph":{"nodes":[{"id":<slug>,"label":<text>,"kind":<"process"|"decision"|"terminator"|"note">}],"edges":[{"from":<id>,"to":<id>,"label":<optional>}]}}  (a real flowchart, not a straight line: every "decision" node needs ≥2 labeled outgoing edges to different nodes)`,
  toolParams: () => ({
    type: "object",
    properties: {
      topic: { type: "string", description: "Short subject of the diagram, for the frame title." },
      direction: { type: "string", enum: ["TB", "LR"], description: "Flow direction: top-to-bottom (default) or left-to-right." },
      diagramType: { type: "string", description: 'Optional kind, e.g. "flowchart", "architecture", "sequence".' },
      graph: {
        type: "object",
        description: "The diagram content YOU generate. Emit relationships, not coordinates.",
        properties: {
          nodes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Unique slug." },
                label: { type: "string", description: "Text inside the shape." },
                kind: { type: "string", enum: ["process", "decision", "terminator", "note"] },
              },
              required: ["id", "label"],
            },
          },
          edges: {
            type: "array",
            items: {
              type: "object",
              properties: {
                from: { type: "string" },
                to: { type: "string" },
                label: { type: "string" },
              },
              required: ["from", "to"],
            },
          },
        },
        required: ["nodes"],
      },
    },
    required: ["topic", "graph"],
  }),
  parse: (raw) => {
    const topic = str(raw.topic);
    if (!topic) return { error: "What should I diagram?" };
    const graph = parseDiagramGraph(raw.graph);
    if (!graph) return { error: `I couldn't build a diagram for "${topic}" — try naming the steps or parts you want.` };
    const diagramType = str(raw.diagramType);
    const direction = str(raw.direction)?.toUpperCase();
    return {
      action: "draw_diagram",
      topic,
      graph,
      ...(diagramType ? { diagramType } : {}),
      ...(direction === "LR" || direction === "TB" ? { direction: direction as "LR" | "TB" } : {}),
    };
  },
  resolve: (intent) => {
    if (intent.action !== "draw_diagram") return { error: "intent mismatch" };
    return {
      effect: {
        kind: "command",
        command: {
          kind: "draw-diagram",
          topic: intent.topic,
          graph: intent.graph,
          ...(intent.diagramType ? { diagramType: intent.diagramType } : {}),
          ...(intent.direction ? { direction: intent.direction } : {}),
        },
      },
      destructive: false,
      summary: `Draw a diagram of ${intent.topic}`,
    };
  },
};
