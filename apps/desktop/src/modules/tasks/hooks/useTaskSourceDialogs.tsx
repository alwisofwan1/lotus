"use client";

import { useState } from "react";
import { TaskComposerModal } from "@/modules/tasks/components/TaskComposerModal";
import { AddTicketSourceModal } from "@/modules/tasks/components/AddTicketSourceModal";
import { NotionFieldsSheet } from "@/modules/tasks/components/NotionFieldsSheet";
import { NewNotionTicketDialog } from "@/modules/tasks/components/NewNotionTicketDialog";
import { AddNotionDatabaseSheet } from "@/modules/tasks/components/AddNotionDatabaseSheet";
import { AddGitHubRepoSheet } from "@/modules/tasks/components/AddGitHubRepoSheet";
import { TicketSourceMark } from "@/modules/tasks/components/TicketSourceMark";
import { useGhAccounts } from "@/modules/tasks/hooks/useGhAccounts";
import { useNotionAccount } from "@/modules/tasks/hooks/useNotionAccount";
import type { useVaultPath } from "@/modules/tasks/hooks/useVaultPath";
import type { GhAccount } from "@/modules/connectors/services/connectors-api";
import type { GitHubIssuesClient, GitHubSourceConfig } from "@/modules/tasks/services/github-issues-source";
import type { NotionSourceClient, NotionSourceConfig } from "@/modules/tasks/services/notion-source";
import type { TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { TasksSelection } from "@/modules/tasks/hooks/useTaskListView";
import { capabilitiesOf, type TrackerProject } from "@/modules/tasks/types";

export type TasksVault = Pick<ReturnType<typeof useVaultPath>, "path" | "connect" | "disconnect"> &
  Partial<Pick<ReturnType<typeof useVaultPath>, "addNotionSource" | "addGitHubSource" | "removeSource" | "sources">>;

interface Options {
  board: TrackerBoard;
  vault: TasksVault;
  notion: NotionSourceClient;
  github: Pick<GitHubIssuesClient, "listRepos" | "forget">;
  /** Injected by tests; gh's logins otherwise. */
  ghAccountsOverride?: GhAccount[] | null;
  selection: TasksSelection;
  selectView: (next: TasksSelection) => void;
  setSelectedTaskId: (id: string | null) => void;
  onOpenConnectors?: () => void;
  /** Obsidian was picked in "Add a ticket source": open the vault's folder form, wherever it lives. */
  onPickObsidian: () => void;
  writableProjects: readonly TrackerProject[];
  notesPlace: TrackerProject | null;
}

/**
 * The dialogs a Tasks list opens on its own (not on an open task): New task — or a new ticket on a
 * Manage Notion board — "Add a ticket source" and its Notion and GitHub sheets, a Notion board's
 * field mapping, and removing a source. Shared by the full Tasks surface and the Canvas Dock's.
 */
export function useTaskSourceDialogs({ board, vault, notion, github, ghAccountsOverride, selection, selectView, setSelectedTaskId, onOpenConnectors, onPickObsidian, writableProjects, notesPlace }: Options) {
  const [composing, setComposing] = useState(false);
  /** "Add a ticket source" is open. */
  const [addingSource, setAddingSource] = useState(false);
  /** "Add a Notion database" is open. */
  const [addingNotion, setAddingNotion] = useState(false);
  const notionAccount = useNotionAccount();
  /** "Add a GitHub repo" is open. */
  const [addingGitHub, setAddingGitHub] = useState(false);
  const ghAccountsRead = useGhAccounts();
  const ghAccounts = ghAccountsOverride !== undefined ? ghAccountsOverride : ghAccountsRead;
  /** The Notion source whose fields are being remapped, by id. */
  const [remapping, setRemapping] = useState<string | null>(null);
  /** The Notion board a new ticket is being made in, from New task. */
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const notionConfigOf = (id: string) =>
    vault.sources?.find((source): source is NotionSourceConfig => source.kind === "notion" && source.id === id) ?? null;
  const remappingSource = remapping ? notionConfigOf(remapping) : null;

  const viewed = typeof selection === "string" && selection !== "active" ? board.projectsById.get(selection) : undefined;
  const selectedNotionSource = viewed?.source?.kind === "notion" ? viewed : null;
  const selectedGitHubSource = viewed?.source?.kind === "github" ? viewed : null;

  // On a Manage Notion board, New task makes a ticket in that database (S49).
  const startNewTask = () =>
    selectedNotionSource && notionConfigOf(selectedNotionSource.id)?.permission === "manage"
      ? setCreatingIn(selectedNotionSource.id)
      : setComposing(true);

  /** Removing the Notion board or GitHub repo in view from Tasks; nothing changes at the source. */
  const removable = (selectedNotionSource ?? selectedGitHubSource) && vault.removeSource ? (selectedNotionSource ?? selectedGitHubSource) : null;
  const removeSource = () => {
    if (!removable) return;
    vault.removeSource?.(removable.id);
    const forget = removable.source?.kind === "notion" ? notion.forget(removable.id) : github.forget(removable.id);
    void forget.catch(() => {
      /* only the offline copy is left behind; nothing reads it without the source */
    });
    selectView(null);
  };
  /** The Notion board in view can have its fields remapped. */
  const remappable = selectedNotionSource && notionConfigOf(selectedNotionSource.id) && vault.addNotionSource ? selectedNotionSource : null;
  const notesMark = notesPlace?.source ? <TicketSourceMark kind={notesPlace.source.kind} size={12} /> : null;

  const overlays = (
    <>
      {composing ? (
        <TaskComposerModal
          // A ticket is born in Notion and copied over by hand, so the composer must never offer to
          // create one here.
          projects={writableProjects}
          // The project the list is scoped to is the obvious home for a task typed while looking at
          // it. "All tasks" names none, so the first project stands in and can be changed.
          defaultProjectId={viewed && capabilitiesOf(viewed).holdsTasks ? viewed.id : null}
          onCreate={board.createTask}
          onClose={() => setComposing(false)}
        />
      ) : null}
      {addingNotion && notionAccount?.state === "connected" ? (
        <AddNotionDatabaseSheet
          account={notionAccount}
          client={notion}
          existingIds={new Set(board.projects.filter((p) => p.source?.kind === "notion").map((p) => p.id))}
          notesName={notesPlace?.name ?? null}
          notesMark={notesMark}
          onAdd={(config: NotionSourceConfig) => {
            vault.addNotionSource?.(config);
            setAddingNotion(false);
            selectView(config.id);
          }}
          onClose={() => setAddingNotion(false)}
        />
      ) : null}
      {addingGitHub && ghAccounts && ghAccounts.length > 0 ? (
        <AddGitHubRepoSheet
          accounts={ghAccounts}
          client={github}
          isAdded={(repo) => (vault.sources ?? []).some((source) => source.kind === "github" && source.repo.toLowerCase() === repo.toLowerCase())}
          onAdd={(config: GitHubSourceConfig) => {
            vault.addGitHubSource?.(config);
            setAddingGitHub(false);
            selectView(config.id);
          }}
          onClose={() => setAddingGitHub(false)}
        />
      ) : null}
      {creatingIn ? (
        <NewNotionTicketDialog
          boardName={board.projectsById.get(creatingIn)?.name ?? "Notion"}
          onCreate={(title) => notion.create(creatingIn, title, null)}
          onRefresh={board.refresh}
          onDone={(row) => {
            board.notionRows?.putRow(creatingIn, row);
            setCreatingIn(null);
            setSelectedTaskId(row.pageId);
          }}
          onClose={() => setCreatingIn(null)}
        />
      ) : null}
      {remappingSource ? (
        <NotionFieldsSheet
          source={remappingSource}
          client={notion}
          notesName={notesPlace?.name ?? null}
          notesMark={notesMark}
          onSave={(config) => {
            vault.addNotionSource?.(config);
            setRemapping(null);
          }}
          onClose={() => setRemapping(null)}
        />
      ) : null}
      {addingSource ? (
        <AddTicketSourceModal
          hasObsidian={Boolean(vault.path)}
          notionConnected={notionAccount?.state === "connected"}
          onPickNotion={() => {
            setAddingSource(false);
            setAddingNotion(true);
          }}
          githubAccounts={ghAccounts ? ghAccounts.length : null}
          onPickGitHub={() => {
            setAddingSource(false);
            setAddingGitHub(true);
          }}
          onOpenConnectors={
            onOpenConnectors
              ? () => {
                  setAddingSource(false);
                  onOpenConnectors();
                }
              : undefined
          }
          onPickObsidian={() => {
            setAddingSource(false);
            onPickObsidian();
          }}
          onClose={() => setAddingSource(false)}
        />
      ) : null}
    </>
  );

  /** Escape's fallback for focus that wandered outside a sheet: closes the innermost; false if none. */
  const closeOverlay = (): boolean => {
    if (addingNotion) setAddingNotion(false);
    else if (addingGitHub) setAddingGitHub(false);
    else if (addingSource) setAddingSource(false);
    else if (composing) setComposing(false);
    else return false;
    return true;
  };

  return {
    startNewTask,
    openAddSource: () => setAddingSource(true),
    /** The source "Remove source" acts on, or null when the view is not a removable source. */
    removable,
    removeSource,
    /** The Notion board "Fields" remaps, or null. */
    remappable,
    remap: setRemapping,
    overlays,
    closeOverlay,
  };
}
