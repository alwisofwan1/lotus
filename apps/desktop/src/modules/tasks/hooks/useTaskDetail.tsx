"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { SkeletonDetail } from "@/components/resource/resource-kit";
import { PresetEditorModal } from "@/modules/tasks/components/PresetEditorModal";
import { GitHubIssuePanel } from "@/modules/tasks/components/GitHubIssuePanel";
import { TasksToast } from "@/modules/tasks/components/TasksToast";
import type { NotionSubTicketsProps } from "@/modules/tasks/components/NotionSubTickets";
import { TrashTicketDialog } from "@/modules/tasks/components/TrashTicketDialog";
import { NotionRowPanel, type NotionEditing } from "@/modules/tasks/components/NotionRowPanel";
import { TaskDetailPanel } from "@/modules/tasks/components/TaskDetailPanel";
import { VaultTicketPanel } from "@/modules/tasks/components/VaultTicketPanel";
import { NoteRefreshSheet } from "@/modules/tasks/components/NoteRefreshSheet";
import { TicketSourceMark } from "@/modules/tasks/components/TicketSourceMark";
import { notionTicketBody, type FactoryRef, type FactoryRunClient } from "@/modules/factory";
import { factoryNotionTicket } from "@/lib/tauri/graph-run";
import type { GitHubIssuesClient, GitHubSourceConfig } from "@/modules/tasks/services/github-issues-source";
import type { NotionRow, NotionSourceClient, NotionSourceConfig } from "@/modules/tasks/services/notion-source";
import { notionIsNewer, notionPageIdOf, pullTime, PULLED_SECTION, samePageId } from "@/modules/tasks/services/notes-pull";
import { TICKET_SOURCE_LABELS } from "@/modules/tasks/services/ticket-sources";
import { tasksFromTicket } from "@/modules/tasks/services/ticket-to-task";
import type { DelegationPreset } from "@/modules/tasks/services/delegation-preset";
import { useTicketEditing } from "@/modules/tasks/hooks/useTicketEditing";
import { useTicketDelegation } from "@/modules/tasks/hooks/useTicketDelegation";
import type { FindIssueCheckout } from "@/modules/tasks/hooks/useIssueCheckout";
import type { TaskSpawner } from "@/modules/tasks/services/task-spawner";
import { LOTUS_VOCABULARY, type StatusVocabulary } from "@/modules/tasks/services/task-vocabulary";
import { toTrackerTask } from "@/modules/tasks/services/task-mapping";
import { listPosition } from "@/modules/tasks/services/task-detail";
import type { OpenedTask, TrackerBoard } from "@/modules/tasks/hooks/useTrackerBoard";
import type { TrackerProject, TrackerTask } from "@/modules/tasks/types";

export interface TaskDetailOptions {
  board: TrackerBoard;
  sources: readonly { kind: string }[] | undefined;
  spawner: TaskSpawner | null;
  delegateUnavailable?: string;
  defaultTargetFolder: string | null;
  selectedTaskId: string | null;
  setSelectedTaskId: (id: string | null) => void;
  /** The rows as the list draws them, for the ↑ ↓ steppers. */
  drawnIds: readonly string[];
  onClose: () => void;
  /** Surface controls drawn at the right of every panel's bar (the sidebar toggle). */
  barTrailing?: ReactNode;
  notion: NotionSourceClient;
  github: Pick<GitHubIssuesClient, "readIssue">;
  factoryRuns: FactoryRunClient;
  findCheckout?: FindIssueCheckout;
  onOpenFactoryRun?: (repo: string, issue: FactoryRef, tab?: "chief") => void;
  keyOf: (task: TrackerTask) => string | null;
  vocabularyOf: (task: TrackerTask) => StatusVocabulary;
  /** Ticket row id → the vault note matched to it by key. */
  notes: ReadonlyMap<string, string>;
  /** The Obsidian source notes live in, if any. */
  notesPlace: TrackerProject | null;
}

/**
 * The open record of a Tasks list: read when a row opens, re-read quietly when it changes outside,
 * and shown in the panel for its kind (task, vault ticket, Notion row, GitHub issue) with every
 * action those panels offer — delegate, edit, trash, refresh a note from Notion, Factory runs.
 *
 * Shared by the full Tasks surface and the Canvas Dock's Tasks. Returns the panel (null with no
 * row open), the overlays that belong to it, and the delegation (its presets feed the navigation).
 */
export function useTaskDetail(options: TaskDetailOptions) {
  const { board, sources, selectedTaskId, setSelectedTaskId, drawnIds, onClose, barTrailing, notion, github, factoryRuns, onOpenFactoryRun, keyOf, vocabularyOf, notes, notesPlace } = options;
  /*
    The WHOLE stored task, read when a row is opened. `undefined` is "still reading", `null` is "the
    store could not produce it" — a panel that conflated them would show an empty record for a
    failed read.
  */
  const [openTask, setOpenTask] = useState<OpenedTask | null | undefined>(undefined);
  /** `"new"` for a fresh preset, a preset to edit it, `null` when no editor is open. */
  const [presetEditor, setPresetEditor] = useState<DelegationPreset | "new" | null>(null);
  const ticket = useTicketDelegation({ ...options, openTask });
  const { delegation, delegateError, setDelegateError, delegatingTicket, writableProjects, targetProjectId, setTicketTarget } = ticket;
  const position = selectedTaskId ? listPosition(drawnIds, selectedTaskId) : null;

  const notionConfigOf = (id: string) =>
    sources?.find((source): source is NotionSourceConfig => source.kind === "notion" && (source as NotionSourceConfig).id === id) ?? null;
  // The open Notion ticket as the list has it now (syncs and writes keep it current), else as opened.
  const notionRowShown =
    openTask?.kind === "notion" ? (board.notionRows?.rowOf(openTask.projectId, openTask.row.pageId) ?? openTask.row) : null;

  /** The project of the open row — for a ticket, the source it came from. */
  const selectedProjectId = useMemo(
    () => (selectedTaskId ? board.tasks.find((task) => task.id === selectedTaskId)?.projectId ?? null : null),
    [board.tasks, selectedTaskId],
  );
  /*
    The open vault ticket, editable. Re-read through the same board call that opened it, so an
    outside change arrives in exactly the shape the panel was first given.
  */
  const rereadTicket = useCallback(
    async (file: string) => {
      if (!selectedProjectId) return null;
      const fresh = await board.openTask(selectedProjectId, file);
      return fresh?.kind === "ticket" ? fresh.detail : null;
    },
    [board, selectedProjectId],
  );
  const ticketEditing = useTicketEditing(openTask?.kind === "ticket" ? openTask.detail : null, board.saveTicket, rereadTicket, board.vaultVersion);

  /** The ticket whose trash is being confirmed, and the one just trashed (the Undo toast). */
  const [trashing, setTrashing] = useState<{ projectId: string; row: NotionRow } | null>(null);
  const [trashed, setTrashed] = useState<{ projectId: string; row: NotionRow; busy?: boolean; error?: string } | null>(null);
  /** Undo keeps its toast until Notion answers; anything but `saved` is said there, with Try again. */
  const undoTrash = useCallback(() => {
    const done = trashed;
    if (!done || done.busy) return;
    setTrashed({ ...done, busy: true, error: undefined });
    const failed = (error: string) => setTrashed((now) => (now?.row.pageId === done.row.pageId ? { ...done, busy: false, error } : now));
    void notion
      .trash(done.projectId, done.row.pageId, false)
      .then((outcome) => {
        if (outcome.outcome !== "saved") return failed("message" in outcome ? outcome.message : "Notion did not restore it.");
        board.notionRows?.putRow(done.projectId, outcome.row);
        setTrashed((now) => (now?.row.pageId === done.row.pageId ? null : now));
      })
      .catch((cause) => failed(String(cause)));
    // `notion` and `board.notionRows` are read at the moment of Undo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trashed]);
  const dismissTrashed = useCallback(() => setTrashed(null), []);

  /** A Notion ticket's sub-tickets (from the board's rows), the form to add one, and its main ticket. */
  const notionSubTickets = (projectId: string, row: NotionRow): NotionSubTicketsProps => {
    const config = notionConfigOf(projectId);
    const add: NotionSubTicketsProps["add"] =
      config?.permission !== "manage"
        ? null
        : !config.mapping.parent
          ? "unmapped"
          : {
              boardName: config.name,
              onRefresh: board.refresh,
              onAdd: async (title) => {
                const outcome = await notion.create(projectId, title, row.pageId);
                if (outcome.outcome === "saved") board.notionRows?.putRow(projectId, outcome.row);
                return outcome;
              },
            };
    const parentId = row.parents[0];
    return {
      rows: board.notionRows?.childrenOf(projectId, row.pageId) ?? [],
      add,
      onOpen: setSelectedTaskId,
      parent: parentId ? (board.notionRows?.rowOf(projectId, parentId) ?? null) : null,
    };
  };
  /** A Manage source's ticket can be changed here; Rust checks the permission again before writing. */
  const notionEditing = (projectId: string, row: NotionRow): NotionEditing | undefined => {
    if (notionConfigOf(projectId)?.permission !== "manage") return undefined;
    return {
      people: board.notionRows?.peopleOf(projectId) ?? [],
      labels: board.notionRows?.labelsOf(projectId) ?? [],
      onTrash: () => setTrashing({ projectId, row }),
      writeBody: (seen, markdown) => notion.writeBody(projectId, row.pageId, seen, markdown),
      write: async (change, seen) => {
        const outcome = await notion.write(projectId, change, seen);
        const now = outcome.outcome === "saved" ? outcome.row : "fresh" in outcome ? outcome.fresh : null;
        if (now) board.notionRows?.applyRow(projectId, now);
        return outcome;
      },
    };
  };

  /**
   * A Factory Run needs the source's repo AND its gh account; both come from the settings entry
   * only, so an issue whose source is gone shows no Factory Run rather than a guessed account.
   */
  const githubFactoryOf = (sourceId: string) => {
    const source = sources?.find((s): s is GitHubSourceConfig => s.kind === "github" && (s as GitHubSourceConfig).id === sourceId);
    return source
      ? { client: factoryRuns, repo: source.repo, account: source.account, workspaces: ticket.localWorkspaces, onOpenRun: onOpenFactoryRun }
      : undefined;
  };
  /**
   * A Notion ticket built as a Factory Run (#168): its code is in one of the GitHub sources, picked
   * on the card. The page is read when the run starts — read only, nothing is written to Notion.
   */
  const notionFactoryOf = (sourceId: string, pageId: string) => ({
    client: factoryRuns,
    sourceId,
    repos: (sources ?? [])
      .filter((s): s is GitHubSourceConfig => s.kind === "github")
      .map(({ id, repo, account }) => ({ id, repo, account })),
    workspaces: ticket.localWorkspaces,
    readBody: async () => notionTicketBody(await factoryNotionTicket(pageId)),
    onOpenRun: onOpenFactoryRun,
  });

  /*
    The Notion page an open vault note can be refreshed from (PLAN S38): the ticket matched to it by
    key, else the page its `notion:` link names, if that page is on a board here.
  */
  const [pulling, setPulling] = useState(false);
  // A review belongs to the note it was opened on; stepping to another note closes it.
  useEffect(() => setPulling(false), [selectedTaskId]);
  // Every panel shows why the last Delegate failed (LOT2-108); it belongs to the panel it failed on.
  useEffect(() => setDelegateError(null), [selectedTaskId, setDelegateError]);
  const openNote = openTask?.kind === "ticket" ? (ticketEditing?.state.detail ?? openTask.detail) : null;
  const pullSource = useMemo(() => {
    if (!openNote || !board.saveTicket) return null;
    const file = openNote.ticket.file;
    let found: TrackerTask | undefined;
    for (const [rowId, noteFile] of notes) {
      if (noteFile !== file) continue;
      found = board.tasks.find((task) => task.id === rowId);
      if (found) break;
    }
    const linked = notionPageIdOf(openNote.ticket.notion);
    if (!found && linked) {
      found = board.tasks.find((task) => board.projectsById.get(task.projectId)?.source?.kind === "notion" && samePageId(task.id, linked));
    }
    const row = found ? board.notionRows?.rowOf(found.projectId, found.id) : null;
    return row ? row : null;
  }, [board.notionRows, board.projectsById, board.saveTicket, board.tasks, notes, openNote]);
  const pulledBody = openNote?.sections.find((section) => section.heading === PULLED_SECTION)?.body ?? "";
  /*
    The page's edit time is read BEFORE its body, so the body holds at least that version and the
    note is never stamped newer than what it got.
  */
  const loadPull = async () => {
    const pageId = pullSource!.pageId;
    const editedAt = notion.pageEditedTime ? await notion.pageEditedTime(pageId) : pullSource!.lastEditedTime;
    return { editedAt, page: await notion.pageMarkdown(pageId) };
  };
  const applyPull = async (body: string | null, editedAt: string): Promise<string | null> => {
    if (!openNote || !pullSource || !board.saveTicket) return "This note cannot be updated from here.";
    try {
      const outcome = await board.saveTicket(openNote.ticket.file, openNote.revision, {
        ...(body !== null ? { ownedSection: { heading: PULLED_SECTION, body } } : {}),
        notionPulled: editedAt,
      });
      // The editor holds its own copy of the note; it reads the file again rather than guess.
      ticketEditing?.reload();
      return outcome.kind === "conflict" ? "This note changed in Obsidian a moment ago, so nothing was written. Review the changes again." : null;
    } catch (cause) {
      return `The note was not updated: ${String(cause)}`;
    }
  };
  const noteOf = (rowId: string) => {
    const file = notes.get(rowId);
    if (!file || !notesPlace?.source) return undefined;
    return {
      name: `${notesPlace.name} / ${file.split("/").pop() ?? file}`,
      mark: <TicketSourceMark kind={notesPlace.source.kind} size={12} />,
      hint: `Your ${TICKET_SOURCE_LABELS[notesPlace.source.kind]} note for this ticket, matched by key.`,
      onOpen: () => setSelectedTaskId(file),
    };
  };

  // Reading the record is a trip to the store, so it happens when a row is opened, not on render.
  useEffect(() => {
    if (!selectedTaskId) {
      setOpenTask(undefined);
      return;
    }
    const row = board.tasks.find((task) => task.id === selectedTaskId);
    if (!row) return;
    let cancelled = false;
    setOpenTask(undefined);
    void board.openTask(row.projectId, selectedTaskId).then((full) => {
      if (!cancelled) setOpenTask(full);
    });
    return () => {
      cancelled = true;
    };
    // `board.tasks` is a new array whenever anything in the list changes — including this task's
    // own optimistic edit, which must not re-read the record it just changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.openTask, selectedTaskId]);

  /*
    The open task changed outside this window — an agent reported, a reviewer gave a verdict. Read
    it again, QUIETLY: the record on screen stays until the new one arrives.
  */
  const lastChange = board.lastChange;
  useEffect(() => {
    if (!lastChange || lastChange.taskId !== selectedTaskId) return;
    let cancelled = false;
    void board.openTask(lastChange.workspaceId, lastChange.taskId).then((full) => {
      if (!cancelled && full) setOpenTask(full);
    });
    return () => {
      cancelled = true;
    };
    // Keyed on the change alone: opening a different task is the effect above's job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastChange]);

  const workedAs = (ref: string) =>
    tasksFromTicket(board.tasks, ref).map((task) => ({
      id: task.id,
      key: keyOf(task),
      status: task.status,
      vocabulary: vocabularyOf(task),
      projectName: board.projectsById.get(task.projectId)?.name ?? "",
    }));
  const ticketDelegation = {
    presets: delegation.presets,
    ready: delegation.ready,
    busy: delegatingTicket,
    error: delegateError,
    targets: writableProjects,
    targetId: targetProjectId ?? "",
    onTargetChange: setTicketTarget,
    onNewPreset: () => setPresetEditor("new"),
    onEditPreset: setPresetEditor,
  };
  const back = () => setSelectedTaskId(null);
  const projectName = (id: string | null, fallback: string) => (id && board.projectsById.get(id)?.name) || fallback;

  const panel: ReactNode = !selectedTaskId ? null : openTask === undefined ? (
    <div className="tk-skel-detail">
      <SkeletonDetail label="Reading the task" />
    </div>
  ) : openTask === null ? (
    <p className="tk-error">That task could not be read.</p>
  ) : openTask.kind === "notion" ? (
    <NotionRowPanel
      // One page per ticket: nothing typed or waiting on one carries to the next.
      key={openTask.row.pageId}
      row={notionRowShown ?? openTask.row}
      client={notion}
      editing={notionEditing(openTask.projectId, notionRowShown ?? openTask.row)}
      subTickets={notionSubTickets(openTask.projectId, notionRowShown ?? openTask.row)}
      workedAs={workedAs(openTask.row.pageId)}
      note={noteOf(openTask.row.pageId)}
      factory={notionFactoryOf(openTask.projectId, openTask.row.pageId)}
      onOpenTask={setSelectedTaskId}
      delegation={{
        ...ticketDelegation,
        onDelegate: (preset, body) => void ticket.delegateNotion(openTask.row, projectName(openTask.projectId, "Notion"), preset, body),
      }}
      projectName={projectName(openTask.projectId, "Notion")}
      syncLine={board.projectsById.get(openTask.projectId)?.source?.syncLine}
      vocabulary={board.projectsById.get(openTask.projectId)?.vocabulary ?? LOTUS_VOCABULARY}
      position={position}
      onBack={back}
      onStep={setSelectedTaskId}
      barTrailing={barTrailing}
    />
  ) : openTask.kind === "github" ? (
    <GitHubIssuePanel
      key={openTask.issue.number}
      issue={openTask.issue}
      sourceId={openTask.projectId}
      client={github}
      delegation={{
        ...ticketDelegation,
        onDelegate: (preset, read) => void ticket.delegateGitHub(openTask.projectId, read, projectName(openTask.projectId, "GitHub"), preset),
      }}
      factory={githubFactoryOf(openTask.projectId)}
      projectName={projectName(openTask.projectId, "GitHub")}
      position={position}
      onBack={back}
      onStep={setSelectedTaskId}
      barTrailing={barTrailing}
    />
  ) : openTask.kind === "ticket" ? (
    <VaultTicketPanel
      detail={openTask.detail}
      projectName={projectName(selectedProjectId, "Tickets")}
      onBack={back}
      position={position}
      onStep={setSelectedTaskId}
      barTrailing={barTrailing}
      editing={ticketEditing}
      pull={
        pullSource
          ? {
              section: PULLED_SECTION,
              editedAt: pullSource.lastEditedTime,
              url: pullSource.url,
              pulledAt: openNote?.ticket.notionPulled ?? null,
              newer: notionIsNewer(pullSource.lastEditedTime, openNote?.ticket.notionPulled),
              format: pullTime,
              onReview: () => setPulling(true),
            }
          : null
      }
      hasKey={(key) => board.tasks.some((task) => task.key === key)}
      workedAs={workedAs(openTask.detail.ticket.file)}
      onOpenTask={setSelectedTaskId}
      delegation={{ ...ticketDelegation, onDelegate: (preset) => void ticket.delegateTicket(openTask.detail, preset) }}
      onOpenKey={(key) => {
        const target = board.tasks.find((task) => task.key === key);
        if (target) setSelectedTaskId(target.id);
      }}
    />
  ) : (
    <TaskDetailPanel
      task={openTask.task}
      /* The key is a LIST fact — prefix plus number — so it is read through the same mapping the
         rows use rather than recomputed from the stored task. */
      taskKey={keyOf(toTrackerTask(openTask.task))}
      project={board.projectsById.get(openTask.task.workspaceId)}
      /* A vault row's id IS its file name, which is exactly what `source.ref` holds. */
      onOpenSource={(ref) => {
        if (board.tasks.some((row) => row.id === ref)) setSelectedTaskId(ref);
      }}
      onResume={(command) => {
        void delegation.resume(openTask.task, command).then((message) => {
          setDelegateError(message);
          if (!message) onClose();
        });
      }}
      delegation={{
        presets: delegation.presets,
        ready: delegation.ready,
        busy: delegation.inFlight.has(openTask.task.id),
        error: delegateError,
        onDelegate: (preset) => {
          // The message is the whole point of delegate returning one: a delegation that threw must
          // not look like a button that did nothing.
          const task = openTask.task;
          void ticket
            .ticketDelegateOptions(task)
            .then((delegateOptions) => delegation.delegate(task, preset, keyOf(toTrackerTask(task)), delegateOptions))
            .then((message) => {
              setDelegateError(message);
              // Tasks covers the work area: a delegation that worked steps out of the way to show it.
              if (!message) onClose();
            });
        },
        onNewPreset: () => setPresetEditor("new"),
        onEditPreset: setPresetEditor,
      }}
      onBack={back}
      position={position}
      onStep={setSelectedTaskId}
      barTrailing={barTrailing}
      onEditBody={
        board.editTaskBody
          ? (patch) => {
              const { workspaceId, id } = openTask.task;
              // The record on screen follows at once, so the editor's stored value is what was just
              // saved — not the older text an outside change would be compared with.
              setOpenTask((current) =>
                current && current.kind === "task" && current.task.id === id ? { ...current, task: { ...current.task, ...patch } } : current,
              );
              void board.editTaskBody?.(workspaceId, id, patch);
            }
          : undefined
      }
      onEdit={(taskId, patch) => {
        // The panel is shown from the record just read, so it has to be told too — otherwise the
        // mark you just changed springs back while the list shows the change.
        setOpenTask((current) => (current && current.kind === "task" ? { ...current, task: { ...current.task, ...patch } } : current));
        void board.editTask(taskId, patch);
      }}
    />
  );

  const overlays = (
    <>
      {pulling && pullSource && openNote ? (
        <NoteRefreshSheet
          noteKey={openNote.ticket.ticket || openNote.ticket.file}
          keptHeadings={openNote.sections.flatMap((section) => (section.heading ? [section.heading] : []))}
          current={pulledBody}
          pulledAt={openNote.ticket.notionPulled ?? null}
          load={loadPull}
          onApply={applyPull}
          blockedReason={
            ticketEditing?.state.dirty || ticketEditing?.state.saving ? "Your typing in this note is still being saved — try again in a moment." : null
          }
          onClose={() => setPulling(false)}
        />
      ) : null}
      {trashing ? (
        <TrashTicketDialog
          row={trashing.row}
          boardName={board.projectsById.get(trashing.projectId)?.name ?? "Notion"}
          subTickets={board.notionRows?.subTicketsOf(trashing.projectId, trashing.row.pageId) ?? 0}
          onConfirm={() => notion.trash(trashing.projectId, trashing.row.pageId, true)}
          onDone={() => {
            board.notionRows?.removeRow(trashing.projectId, trashing.row.pageId);
            setTrashed(trashing);
            setTrashing(null);
            setSelectedTaskId(null);
          }}
          onClose={() => setTrashing(null)}
        />
      ) : null}
      {trashed ? (
        <TasksToast
          label="Moved to trash"
          message={trashed.error ? `Could not undo: ${trashed.error}` : `${trashed.row.key ?? "The ticket"} moved to trash in Notion`}
          action={trashed.error ? "Try again" : trashed.busy ? "Restoring…" : "Undo"}
          onAction={undoTrash}
          onDismiss={dismissTrashed}
          // A failed Undo stays until it is dealt with; the ticket is still in Notion's trash.
          ms={trashed.error ? 60_000 : 10_000}
        />
      ) : null}
      {presetEditor ? (
        <PresetEditorModal
          key={presetEditor === "new" ? "new" : presetEditor.id}
          preset={presetEditor === "new" ? undefined : presetEditor}
          onSave={(draft) => (presetEditor === "new" ? delegation.savePreset(draft) : delegation.updatePreset(presetEditor.id, draft))}
          onRemove={presetEditor === "new" ? undefined : () => void delegation.removePreset(presetEditor.id)}
          onClose={() => setPresetEditor(null)}
        />
      ) : null}
    </>
  );

  /** Closes this hook's innermost open overlay (preset editor, then the note refresh); false if none. */
  const closeOverlay = (): boolean => {
    if (presetEditor) {
      setPresetEditor(null);
      return true;
    }
    if (pulling) {
      setPulling(false);
      return true;
    }
    return false;
  };

  return {
    panel,
    overlays,
    /** The open record: undefined while reading, null when it could not be read. */
    openTask,
    delegation,
    delegateError,
    editPreset: setPresetEditor,
    closeOverlay,
    /** The trash toast is up; another toast waits for it. */
    trashedShowing: Boolean(trashed),
    /** Whether an overlay that Escape should close first is open. */
    overlayOpen: Boolean(presetEditor || pulling),
  };
}
