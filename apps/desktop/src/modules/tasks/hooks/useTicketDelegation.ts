"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createTauriAutomationClient } from "@/modules/automation/services/automation-api";
import type { GitHubIssue, GitHubIssueComment, GitHubSourceConfig } from "@/modules/tasks/services/github-issues-source";
import { GITHUB_ISSUE_WRITE_DENY_RULES, githubIssueRef, namesakeCheckoutNote, taskDraftFromGitHubIssue } from "@/modules/tasks/services/github-delegation";
import { NOTION_WRITE_DENY_RULES, taskDraftFromNotionRow } from "@/modules/tasks/services/notion-delegation";
import type { NotionRow } from "@/modules/tasks/services/notion-source";
import { taskDraftFromTicket, taskToReuseForTicket } from "@/modules/tasks/services/ticket-to-task";
import type { DelegationPreset } from "@/modules/tasks/services/delegation-preset";
import type { VaultTicketDetail } from "@/modules/tasks/services/vault-api";
import { useDelegation } from "@/modules/tasks/hooks/useDelegation";
import type { TaskSpawner } from "@/modules/tasks/services/task-spawner";
import { workspaceInFolder } from "@/modules/tasks/services/delegation-target";
import { useIssueCheckout, type FindIssueCheckout } from "@/modules/tasks/hooks/useIssueCheckout";
import { ticketDelegateOptions as ticketDelegateOptionsFor } from "@/modules/tasks/services/ticket-delegate-options";
import type { OpenedTask, TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { StatusVocabulary } from "@/modules/tasks/services/task-vocabulary";
import { capabilitiesOf, type TrackerTask } from "@/modules/tasks/types";
import type { BridgeTask } from "@/modules/codespace/services/bridge/task-store";

/**
 * The repo a GitHub source reads, from its settings entry; the issue's own github.com URL if that
 * is gone. Null when neither says — a guess would give the task a ref other issues share.
 */
export function githubRepoFor(
  sources: readonly { kind: string }[] | undefined,
  sourceId: string,
  issue: GitHubIssue,
): string | null {
  return (
    sources?.find((source): source is GitHubSourceConfig => source.kind === "github" && (source as GitHubSourceConfig).id === sourceId)?.repo ??
    issue.url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\//)?.[1] ??
    null
  );
}

const NO_WORKSPACE = "Open a workspace first — a ticket needs somewhere to be worked.";

interface Options {
  board: TrackerBoard;
  sources: readonly { kind: string }[] | undefined;
  spawner: TaskSpawner | null;
  delegateUnavailable?: string;
  defaultTargetFolder: string | null;
  /** The record open in the detail, which decides where an agent is born. */
  openTask: OpenedTask | null | undefined;
  findCheckout?: FindIssueCheckout;
  vocabularyOf: (task: TrackerTask) => StatusVocabulary;
  /** Tasks steps aside once a delegation worked, so the new pane is seen. */
  onClose: () => void;
}

/**
 * Delegating the open record to an agent, for every kind of record: a Lotus task carries its own
 * workspace; a ticket (vault, Notion, GitHub) belongs to none, so it goes to the target chosen in
 * the panel, the issue's checkout, or the workspace in the folder on screen, in that order.
 */
export function useTicketDelegation({ board, sources, spawner, delegateUnavailable, defaultTargetFolder, openTask, findCheckout, vocabularyOf, onClose }: Options) {
  // Read when asked, so a workspace opened after the panel is still found.
  const spawnerRef = useRef(spawner);
  useEffect(() => {
    spawnerRef.current = spawner;
  }, [spawner]);
  const localWorkspaces = useCallback(() => spawnerRef.current?.workspaces?.() ?? [], []);
  const findIssueCheckout = useMemo<FindIssueCheckout>(() => {
    if (findCheckout) return findCheckout;
    const client = createTauriAutomationClient();
    return (repo, workspaces, preferred, options) => client.findCheckout(repo, workspaces, preferred, options);
  }, [findCheckout]);
  /** Why the last delegation did not happen. Cleared when another one is attempted. */
  const [delegateError, setDelegateError] = useState<string | null>(null);

  /*
    Stable, so the execution hook is not rebuilt on every render of this panel — an inline arrow
    here rebuilds the spawner's primitives and every callback hanging off them.
  */
  const updateTaskForDelegation = useCallback(
    (taskId: string, patch: Parameters<typeof board.editTask>[1]) => board.editTask(taskId, patch),
    [board],
  );

  /*
    Which workspace a delegation is born into, for BOTH shapes of open record.

    A Lotus task carries its own. A vault ticket carries none — it belongs to no workspace — so it
    is the target chosen in the panel. Reading only the task's left this `null` whenever a ticket
    was open, which made Delegate report "open a workspace first" while a target sat selected
    beside it, and would have spawned into the wrong place had the button been reachable.
  */
  const writableProjects = useMemo(
    () => board.projects.filter((project) => capabilitiesOf(project).holdsTasks),
    [board.projects],
  );
  const [ticketTarget, setTicketTarget] = useState<string | null>(null);
  const [delegatingTicket, setDelegatingTicket] = useState(false);
  const folderTarget = useMemo(
    () => workspaceInFolder(writableProjects, defaultTargetFolder, (id) => spawner?.workspace?.(id)?.cwd),
    [defaultTargetFolder, writableProjects, spawner],
  );
  /*
    A GitHub issue defaults to its repo's checkout (`useIssueCheckout`): the board's folder is where
    the person is looking, the checkout is where the code is. A target picked by hand wins over both.
  */
  const openIssueRepo = openTask?.kind === "github" ? githubRepoFor(sources, openTask.projectId, openTask.issue) : null;
  const issueCheckout = useIssueCheckout(openIssueRepo, localWorkspaces, folderTarget, findIssueCheckout);
  const checkoutTarget =
    issueCheckout && writableProjects.some((project) => project.id === issueCheckout.workspaceId) ? issueCheckout : null;
  const targetProjectId = ticketTarget ?? checkoutTarget?.workspaceId ?? folderTarget ?? writableProjects[0]?.id ?? null;
  // The checkout's folder only when the agent goes to its workspace: a repo inside a parent workspace.
  const issueCheckoutUsed = checkoutTarget && targetProjectId === checkoutTarget.workspaceId ? checkoutTarget : undefined;

  const delegation = useDelegation(
    openTask?.kind === "task"
      ? openTask.task.workspaceId
      : openTask?.kind === "ticket" || openTask?.kind === "notion" || openTask?.kind === "github"
        ? targetProjectId
        : null,
    spawner?.openPane ?? spawner?.addPane ?? null,
    updateTaskForDelegation,
    undefined,
    delegateUnavailable,
    spawner?.launchesAgentDirectly,
  );

  /**
   * The task a ticket is worked as in that workspace: an open one from this ticket is joined, so its
   * history stays in one place; otherwise one is made ALONGSIDE the ticket — the source is never
   * written to, and the task carries the pane, the history and the session.
   */
  const taskForTicket = async (projectId: string, ref: string, draft: () => Parameters<TrackerBoard["createFromTicket"]>[1]) => {
    const reuse = taskToReuseForTicket(board.tasks, ref, projectId, vocabularyOf);
    const reopened = reuse ? await board.openTask(projectId, reuse.id) : null;
    return reopened?.kind === "task" ? reopened.task : await board.createFromTicket(projectId, draft());
  };

  const delegateTicket = async (detail: VaultTicketDetail, preset: DelegationPreset) => {
    const projectId = targetProjectId;
    if (!projectId) {
      setDelegateError(NO_WORKSPACE);
      return;
    }
    setDelegatingTicket(true);
    const target = await taskForTicket(projectId, detail.ticket.file, () => taskDraftFromTicket(detail));
    if (!target) {
      setDelegatingTicket(false);
      return;
    }
    const message = await delegation.delegate(target, preset, detail.ticket.ticket);
    setDelegatingTicket(false);
    setDelegateError(message);
    if (!message) onClose();
  };

  /*
    A Notion ticket, delegated. The agent is denied every Notion MCP tool that writes (PLAN S35),
    and a preset that cannot be denied them is refused.
  */
  const delegateNotion = async (row: NotionRow, sourceName: string, preset: DelegationPreset, body: string | null) => {
    const projectId = targetProjectId;
    if (!projectId) {
      setDelegateError(NO_WORKSPACE);
      return;
    }
    setDelegatingTicket(true);
    const target = await taskForTicket(projectId, row.pageId, () => taskDraftFromNotionRow(row, sourceName, body));
    if (!target) {
      setDelegatingTicket(false);
      return;
    }
    const message = await delegation.delegate(target, preset, row.key, { denyTools: NOTION_WRITE_DENY_RULES });
    setDelegatingTicket(false);
    setDelegateError(message);
    if (!message) onClose();
  };

  /*
    A GitHub issue, delegated (ADR-0048 §11). The agent is denied the `gh issue` and GitHub MCP
    issue writes; pushing and opening a pull request stay open to it.
  */
  const delegateGitHub = async (
    sourceId: string,
    read: { issue: GitHubIssue; comments: readonly GitHubIssueComment[] },
    sourceName: string,
    preset: DelegationPreset,
  ) => {
    const repo = githubRepoFor(sources, sourceId, read.issue);
    if (!repo) {
      setDelegateError("Lotus cannot tell the repo this issue belongs to. Add the repo as a source again, then delegate.");
      return;
    }
    const projectId = targetProjectId;
    if (!projectId) {
      setDelegateError(NO_WORKSPACE);
      return;
    }
    const checkout = issueCheckoutUsed && { cwd: issueCheckoutUsed.cwd, namesake: issueCheckoutUsed.namesake };
    setDelegatingTicket(true);
    const target = await taskForTicket(projectId, githubIssueRef(repo, read.issue.number), () =>
      taskDraftFromGitHubIssue(read.issue, read.comments, repo, sourceName),
    );
    if (!target) {
      setDelegatingTicket(false);
      return;
    }
    const message = await delegation.delegate(target, preset, `#${read.issue.number}`, {
      denyTools: GITHUB_ISSUE_WRITE_DENY_RULES,
      ...(checkout ? { cwd: checkout.cwd } : {}),
      ...(checkout?.namesake ? { note: namesakeCheckoutNote(repo, checkout.namesake) } : {}),
    });
    setDelegatingTicket(false);
    setDelegateError(message);
    if (!message) onClose();
  };

  // A Notion or GitHub task keeps its agents from writing there, however it is delegated.
  const ticketDelegateOptions = useCallback(
    (task: BridgeTask) => ticketDelegateOptionsFor(task, localWorkspaces, findIssueCheckout),
    [findIssueCheckout, localWorkspaces],
  );

  return {
    delegation,
    delegateError,
    setDelegateError,
    delegatingTicket,
    writableProjects,
    targetProjectId,
    setTicketTarget,
    localWorkspaces,
    delegateTicket,
    delegateNotion,
    delegateGitHub,
    ticketDelegateOptions,
  };
}
