import type { Node } from "@xyflow/react";
import { codespaceGitPanelRefresh, type CodespaceGitPanelRefresh } from "@/lib/tauri/codespace";
import { codespaceGitPanelRefreshSsh } from "@/lib/tauri/codespace-git-ssh";
import { getActiveProjectLocation } from "./canvas-active-project";
import type { AgentProfile, WorkspaceContext } from "./refine-dispatch-prompt";
import type { CanvasAgentNodeData } from "../types/canvas";

/**
 * Builds the target agent's profile (Fase 3) from its live canvas node — runner, model, applied
 * skills, and role when present — so the rewrite can be framed for how that agent works. Name falls
 * back to the roster. Returns undefined when nothing useful is known.
 */
export function buildAgentProfile(
  agentId: string,
  nodes: Node[],
  roster: { id: string; name: string }[],
): AgentProfile | undefined {
  const data = nodes.find((node) => node.id === agentId)?.data as CanvasAgentNodeData | undefined;
  const name = data?.name ?? roster.find((agent) => agent.id === agentId)?.name;

  const profile: AgentProfile = {
    name,
    role: typeof data?.role === "string" ? data.role : undefined,
    runner: data?.runner,
    model: data?.model,
    skills: Array.isArray(data?.appliedSkills) && data.appliedSkills.length > 0 ? data.appliedSkills : undefined,
  };

  return profile.name || profile.runner || profile.role || profile.skills ? profile : undefined;
}

/**
 * Gathers live workspace context for dispatch prompt refinement (Fase 2): git state (branch,
 * ahead/behind, changed files) via the existing one-shot panel-refresh command, plus the labels of
 * nodes currently selected on the canvas. Best-effort — git failures (no repo, browser dev) are
 * swallowed and simply omitted. Bounded so the refine prompt stays small, and bounded in time: git
 * that is slow (SSH) or outlives the turn is dropped, never waited for.
 */

const MAX_CHANGED_FILES = 6;
const MAX_SELECTION = 6;

function selectedNodeLabels(nodes: Node[]): string[] {
  return nodes
    .filter((node) => node.selected)
    .slice(0, MAX_SELECTION)
    .map((node) => {
      const data = node.data as { name?: string; title?: string; label?: string } | undefined;
      const name = (data?.name ?? data?.title ?? data?.label ?? "").trim();
      const kind = node.type ?? "node";
      return name ? `${kind} ${name}` : kind;
    });
}

/** The dispatch waits this long for git before it goes without it: a remote refresh runs over SSH. */
export const DISPATCH_GIT_CONTEXT_TIMEOUT_MS = 800;

async function readGitContext(root: string): Promise<WorkspaceContext["git"]> {
  // The branch and changed files a dispatch prompt is framed against are the ones on the
  // project's machine. Asking this one would quietly describe the wrong repo — and a prompt
  // built on the wrong branch is worse than a prompt with no git context at all.
  const machine = getActiveProjectLocation();
  const panel: CodespaceGitPanelRefresh | null = machine
    ? await codespaceGitPanelRefreshSsh({
        target: { host: machine.host, user: machine.user ?? null, port: machine.port ?? null },
        repoRoot: root,
      })
    : await codespaceGitPanelRefresh(root);
  if (!panel) return undefined;
  const files = panel.files.map((file) => file.relativePath).filter(Boolean);
  return {
    branch: panel.summary.branch,
    ahead: panel.summary.ahead,
    behind: panel.summary.behind,
    upstream: panel.summary.upstream ?? undefined,
    changedCount: files.length,
    changedFiles: files.slice(0, MAX_CHANGED_FILES),
  };
}

/** Git context, or undefined once the deadline passes or the turn is aborted — whichever is first. */
function gitContextWithin(root: string, timeoutMs: number, signal?: AbortSignal): Promise<WorkspaceContext["git"]> {
  if (signal?.aborted) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (git: WorkspaceContext["git"]) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(git);
    };
    const onAbort = () => done(undefined);
    timer = setTimeout(() => done(undefined), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    // Not a git repo / command unavailable — omit git context.
    readGitContext(root).then(done, () => done(undefined));
  });
}

export async function gatherDispatchWorkspaceContext(opts: {
  rootDir: string;
  nodes: Node[];
  /** The turn's signal: an aborted turn stops waiting for git. */
  signal?: AbortSignal;
  gitTimeoutMs?: number;
}): Promise<WorkspaceContext> {
  const context: WorkspaceContext = {};

  const root = opts.rootDir?.trim();
  if (root) {
    const git = await gitContextWithin(root, opts.gitTimeoutMs ?? DISPATCH_GIT_CONTEXT_TIMEOUT_MS, opts.signal);
    if (git) context.git = git;
  }

  const selection = selectedNodeLabels(opts.nodes);
  if (selection.length > 0) context.selection = selection;

  return context;
}
