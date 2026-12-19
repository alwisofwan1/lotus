import { normalizeNameQuery } from "../../canvas-name-match";
import { str } from "../args";
import { candidatesOf, projectNameError } from "../errors";
import { resolveProjectByName } from "../name-resolution";
import type { IntentDef } from "../types";

/**
 * Whether a switch_project target is the "previous project" anaphor ("previous"/"last project",
 * "proyek sebelumnya", "proyek tadi") rather than a literal project name. Strips the project noun and
 * checks the REMAINDER is exactly a back-reference word, so a real project named "Last Sprint" (which
 * merely contains "last") is still matched by name, not mistaken for the anaphor.
 */
const PREVIOUS_PROJECT_WORDS = new Set([
  "previous", "prev", "last", "prior", "earlier", "back",
  "sebelumnya", "terakhir", "tadi", "barusan",
]);
function isPreviousProjectTarget(target: string): boolean {
  const rest = normalizeNameQuery(target)
    .split(/\s+/)
    .filter((w) => w && !/^(?:the|project|projects|proyek|canvas|kanvas|workspace|to|ke)$/.test(w))
    .join(" ");
  return PREVIOUS_PROJECT_WORDS.has(rest);
}

export const switchProjectIntent: IntentDef = {
  name: "switch_project",
  description: "Switch the active canvas to another open project by name (e.g. \"switch to project Beta\").",
  destructive: false,
  speak: (i) => (i.action === "switch_project" ? `Switching to ${i.target}` : ""),
  promptSchema: (ctx) =>
    `{"action":"switch_project","target":<project name${ctx.projectNames && ctx.projectNames.length ? `, one of: ${ctx.projectNames.join(", ")}` : ""}>}`,
  toolParams: (ctx) => ({
    type: "object",
    properties: {
      target: {
        type: "string",
        description: "Name of the project to switch to.",
        ...(ctx.projectNames && ctx.projectNames.length ? { enum: ctx.projectNames } : {}),
      },
    },
    required: ["target"],
  }),
  parse: (raw) => {
    const target = str(raw.target);
    if (!target) return { error: "Which project should I switch to?" };
    return { action: "switch_project", target };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "switch_project") return { error: "intent mismatch" };
    const projects = ctx.projects ?? [];
    // Anaphoric "go back to the previous project" — resolve against the pre-computed previous id.
    if (isPreviousProjectTarget(intent.target)) {
      if (!ctx.previousProjectId) return { error: "No previous project to go back to." };
      const prev = projects.find((p) => p.id === ctx.previousProjectId);
      return {
        effect: { kind: "app", command: { type: "switch-project", projectId: ctx.previousProjectId } },
        destructive: false,
        summary: `Switch to ${prev?.name ?? "the previous project"}`,
      };
    }
    if (projects.length === 0) return { error: "No projects are open to switch to." };
    const r = resolveProjectByName(intent.target, projects);
    if (!r.ok) return projectNameError(intent.target, r.reason, candidatesOf(r));
    // Switching to the project already in view is a harmless no-op downstream — say so plainly
    // rather than announce a switch that does nothing.
    const summary = r.id === ctx.activeProjectId ? `Already on ${r.ref.name}` : `Switch to ${r.ref.name}`;
    return {
      effect: { kind: "app", command: { type: "switch-project", projectId: r.id } },
      destructive: false,
      summary,
    };
  },
};

export const openPageIntent: IntentDef = {
  name: "open_page",
  description: "Open an app page: the canvas Settings, or the Canvases gallery to browse projects.",
  destructive: false,
  speak: (i) => (i.action === "open_page" ? (i.page === "settings" ? "Opening settings" : "Opening the canvas gallery") : ""),
  promptSchema: () => `{"action":"open_page","page":"settings"|"canvases"}`,
  toolParams: () => ({
    type: "object",
    properties: { page: { type: "string", enum: ["settings", "canvases"], description: "Which app page to open." } },
    required: ["page"],
  }),
  parse: (raw) => {
    const page = str(raw.page)?.toLowerCase();
    if (page === "settings" || page === "canvases") return { action: "open_page", page };
    return { error: 'Which page — "settings" or "canvases"?' };
  },
  resolve: (intent) => {
    if (intent.action !== "open_page") return { error: "intent mismatch" };
    return {
      effect: { kind: "app", command: { type: "open-page", page: intent.page } },
      destructive: false,
      summary: intent.page === "settings" ? "Open settings" : "Open the canvas gallery",
    };
  },
};

export const newProjectIntent: IntentDef = {
  name: "new_project",
  description: "Create/open a new canvas project (prompts for a project folder).",
  destructive: false,
  speak: () => "Creating a new project",
  promptSchema: () => `{"action":"new_project"}`,
  toolParams: () => ({ type: "object", properties: {} }),
  parse: () => ({ action: "new_project" }),
  resolve: (intent) => {
    if (intent.action !== "new_project") return { error: "intent mismatch" };
    return { effect: { kind: "app", command: { type: "new-project" } }, destructive: false, summary: "New project" };
  },
};

export const closeProjectIntent: IntentDef = {
  name: "close_project",
  description: "Close a project. Defaults to the current project; name one to close it specifically.",
  destructive: true,
  speak: (i) => (i.action === "close_project" ? `Closing ${i.target ?? "this project"}` : ""),
  promptSchema: () => `{"action":"close_project","target":<optional project name; omit for the current project>}`,
  toolParams: () => ({
    type: "object",
    properties: { target: { type: "string", description: "Optional project name. Omit to close the current project." } },
  }),
  parse: (raw) => {
    const target = str(raw.target);
    return { action: "close_project", ...(target ? { target } : {}) };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "close_project") return { error: "intent mismatch" };
    if (intent.target) {
      const projects = ctx.projects ?? [];
      if (projects.length === 0) return { error: "No projects are open." };
      const r = resolveProjectByName(intent.target, projects);
      if (!r.ok) return projectNameError(intent.target, r.reason, candidatesOf(r));
      return {
        effect: { kind: "app", command: { type: "close-project", projectId: r.id } },
        destructive: true,
        summary: `Close ${r.ref.name}`,
      };
    }
    if (!ctx.activeProjectId) return { error: "No project is open to close." };
    return {
      effect: { kind: "app", command: { type: "close-project", projectId: ctx.activeProjectId } },
      destructive: true,
      summary: "Close the current project",
    };
  },
};
