// Command sheet catalog — the single list of things ⌘K can do.
//
// Extracted from CanvasCommandPalette when the centred ⌘K modal merged into the NL command bar
// (2026-08-28). It was the palette's whole substance and none of its chrome, and the merge needed
// it in two places at once: the sheet renders it, and the tests that used to drive it through a
// DOM now drive it directly. Keeping it here also stops the catalog from being re-litigated in a
// component that is otherwise about keyboard handling.
//
// One rule the sheet depends on: `buildCommandSheetItems` is TOTAL and never throws. It is called
// on every keystroke of a bar the user types free-form prose into, and a bad node shape must
// degrade to a missing row, never to an unusable command bar.

import {
  ArrowLeftRight,
  Bot,
  Crosshair,
  Factory,
  Globe,
  Hand,
  Layers,
  LayoutGrid,
  ListChecks,
  Music,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  SquareCheckBig,
  SquareTerminal,
  StickyNote,
  Trash2,
  Users,
  VolumeX,
  Workflow,
  Rows3,
  type LucideIcon,
  MessagesSquare,
} from "lucide-react";
import type { Node } from "@xyflow/react";
import type { CanvasCommand, CanvasCreateNodeKind } from "./canvas-command";
import { runMembersFromSelection } from "../run-node";
import { buildSpawnFirstAgentDefinition, cliToRunnerSpec } from "../spawn-first-agent";
import { SPAWN_VERBS } from "../canvas-nl-fastpath";
import { currentNamePool } from "@/lib/agent-naming";
import type { DetectedCli } from "@/lib/tauri-api";
import { adoptionShapeFor, cellLabel, type RemoteHostCell } from "../remote-host";
import { buildRecentProjects, projectDisplayName } from "../recent-projects";
import type { CanvasSessionRecord } from "../session-record";
import { sessionMetaLine, sessionRowTitle } from "../session-view";
import {
  dispatchActionLabel,
  planSessionDispatch,
  type SessionBoardFacts,
} from "../session-dispatch";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { GROUP_ORDER, HUE, type SheetItem } from "./command-sheet-model";

export * from "./command-sheet-model";
export * from "./command-sheet-filter";

/** SPAWN_VERBS is an alternation for a RegExp; the search index wants plain words. */
const SPAWN_VERB_WORDS = SPAWN_VERBS.split("|").join(" ");


export interface CommandSheetInput {
  nodes: Node[];
  clis: DetectedCli[];
  /** Claude accounts besides the global one, chosen on the one Claude row with ⇥ (issues/07, mockup decision 6). */
  claudeAccounts?: string[];
  /** The account that row launches on; null = the global one. */
  launchAccount?: string | null;
  onCycleAccount?: () => void;
  onOpenSettings?: () => void;
  onOpenCanvases?: () => void;
  /** Silence every voice the canvas speaks with — the Speaker Queue's stop-all (Lotus #176). */
  onStopAllSpeech?: () => void;
  projects?: CodeCanvasProjectMeta[];
  activeProjectId?: string | null;
  onSelectProject?: (projectId: string) => void;
  /** Sessions of the active project (`plans/codecanvas-session-widget/`, Slice 02). */
  sessions?: CanvasSessionRecord[];
  /**
   * Press a session row. One entry point, because what a press means is the dispatcher's decision
   * (`plans/codecanvas-session-refactor/issues/03`).
   */
  onDispatchSession?: (session: CanvasSessionRecord) => void;
  /** Facts about the canvas being looked at, so a row's verb matches what will happen. */
  sessionBoard?: SessionBoardFacts;
  /**
   * Cells the project's machine is already running under its own Standalone Host (ticket 11).
   *
   * Empty or absent for every machine that runs no host — which is most of them — and that is the
   * whole of "a machine without a host shows no trace of this feature": there is no section, no
   * empty state and no disabled row, because the rows are built from this list.
   */
  hostCells?: RemoteHostCell[];
  /** Take a host-owned cell over as a canvas node. */
  onAdoptCell?: (cell: RemoteHostCell) => void;
  /** Factory Runs, one per issue (#146); a row places that issue's run as a Factory node. */
  factoryRuns?: SheetFactoryRun[];
  onAddFactoryRun?: (run: SheetFactoryRun) => void;
  /** Open one run in the Dock's Factory, where its next step (Answer, Approve…) is taken. */
  onOpenFactoryRun?: (run: SheetFactoryRun) => void;
  /** Open the Dock's Factory with New run showing. */
  onNewFactoryRun?: () => void;
  /**
   * Open an app in the Canvas Dock. One row per app instead of a chord each (`plans/canvas-dock/`,
   * revised 2026-10-16): ⌘⇧A is Auto-arrange, and a chord per app does not scale.
   */
  onOpenAutomation?: () => void;
  onOpenFleet?: () => void;
  /** Open tasks from the window's tracker board, this board's workspace first (board 18). */
  trackerTasks?: SheetTrackerTask[];
  /** Place the task as a linked Task node, or centre the node that already shows it. */
  onPlaceTask?: (task: SheetTrackerTask, options?: { openInDock?: boolean }) => void;
}

export interface SheetTrackerTask {
  id: string;
  workspaceId: string;
  title: string;
  /** `FT-12`; null before the task has a number. */
  key: string | null;
  workspaceName: string;
  statusLabel: string;
  /** The Task node already linked to it on this board, if any: the row centres it, never a second one. */
  nodeId: string | null;
}

export interface SheetFactoryRun {
  repo: string;
  /** The issue number, or the Notion ticket id (`TKT-123`). */
  issue: number | string;
  title: string;
  /** Working, Needs you, Ready, Stopped. */
  statusWord: string;
  /** The verb for a run that waits for you (Answer, Approve…); empty otherwise. */
  next?: string;
}

/** Factory states that are over: their runs are not offered from the sheet. */
const FACTORY_PAST = new Set(["Stopped", "Done"]);
const FACTORY_TONE: Record<string, "ok" | "warn" | "danger"> = { "Needs you": "warn", "Recovery required": "danger" };

const CREATE_NODE_ITEMS: Array<{
  type: CanvasCreateNodeKind;
  title: string;
  detail: string;
  Icon: LucideIcon;
  hue: string;
}> = [
  { type: "note", title: "Create Note", detail: "Capture context or instructions", Icon: StickyNote, hue: HUE.note },
  { type: "terminal", title: "Create Terminal", detail: "Start a native-backed canvas terminal", Icon: SquareTerminal, hue: HUE.accent },
  { type: "plan", title: "Create Plan", detail: "Track ordered workflow steps", Icon: ListChecks, hue: HUE.info },
  { type: "task", title: "Create Task", detail: "Define work for an agent or team", Icon: SquareCheckBig, hue: HUE.task },
  { type: "context", title: "Create Context", detail: "Share artifacts between agents", Icon: Layers, hue: HUE.info },
  { type: "critic", title: "Create Critic", detail: "Add a verification gate", Icon: ShieldCheck, hue: HUE.warn },
  { type: "human-gate", title: "Create Human Gate", detail: "Pause a run for approval", Icon: Hand, hue: HUE.warn },
  { type: "team", title: "Create Team", detail: "Coordinate multiple agents", Icon: Users, hue: HUE.agent },
  { type: "music", title: "Create Music Player", detail: "YouTube tracklist player", Icon: Music, hue: HUE.music },
];

export function nodeLabel(node: Node): string {
  const data = node.data ?? {};
  const explicit = data.title ?? data.label ?? data.name ?? data.url;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  if (node.type === "note" && typeof data.content === "string" && data.content.trim()) {
    return data.content.trim().slice(0, 48);
  }
  return `${node.type ?? "node"} ${node.id}`;
}

export function buildCommandSheetItems({
  nodes,
  clis,
  claudeAccounts = [],
  launchAccount = null,
  onCycleAccount,
  onOpenSettings,
  onOpenCanvases,
  onStopAllSpeech,
  projects,
  activeProjectId,
  onSelectProject,
  sessions,
  onDispatchSession,
  sessionBoard,
  hostCells,
  onAdoptCell,
  factoryRuns,
  onAddFactoryRun,
  onOpenFactoryRun,
  onNewFactoryRun,
  onOpenAutomation,
  onOpenFleet,
  trackerTasks,
  onPlaceTask,
}: CommandSheetInput): SheetItem[] {
  // Runner-first launch (ADR-0027, CNVS "⌘K can launch"): each installed CLI spawns an
  // auto-named live agent. Listed first so launching is the palette's primary action.
  const takenNames = nodes.map((n) => (typeof n.data?.name === "string" ? n.data.name : "")).filter(Boolean);
  const launchItems: SheetItem[] = clis.flatMap((cli) => {
    const { runner, runnerCommand } = cliToRunnerSpec(cli);
    const choosable = runner === "claude" && claudeAccounts.length > 0 && !!onCycleAccount;
    const account = choosable ? launchAccount : null;
    return [{
      id: `launch-${cli.id}`,
      title: `Launch ${cli.name}`,
      // The COMMAND, not a sentence. Every launch row used to read "Spawn an auto-named live
      // agent", so a browse list on a machine with seven CLIs printed the same second line seven
      // times — the detail column carried no information at all where it was needed most. The
      // binary that will actually run is the one thing that differs per row.
      detail: `${cli.command} · auto-named agent`,
      // Every verb the NL fast path accepts for a spawn, so the sheet answers the same words the
      // bar does — "open codex" must find this row, not just "launch codex". See SPAWN_VERBS.
      keywords: `${SPAWN_VERB_WORDS} cli agent ${cli.id} ${cli.name} ${runner}${choosable ? ` account ${claudeAccounts.join(" ")}` : ""}`,
      group: "launch",
      tag: "AGENT",
      Icon: Bot,
      hue: HUE.agent,
      action: {
        kind: "command",
        command: {
          kind: "create-agent",
          definition: buildSpawnFirstAgentDefinition(runner, takenNames, { ...(runnerCommand ? { runnerCommand } : {}), pool: currentNamePool() }),
          ...(account ? { options: { account } } : {}),
        },
      },
      ...(choosable ? { cycle: onCycleAccount, account } : {}),
    } satisfies SheetItem];
  });

  /**
   * Cells the project's machine is already running, offered for adoption (ticket 11).
   *
   * **Listed after Launch, and that order is the decision.** Spawning is the palette's primary
   * action and is available on every machine; adoption exists only where a host happens to be
   * running, so it must never push the thing that always works below the fold.
   *
   * **In its own group, and that is the same decision made properly.** These rows used to sit in
   * `launch`, which meant they spent the SAME per-group browse budget: six rows shared between the
   * runners you can start and the cells already running. Two of each fits, so nothing looked wrong
   * — but a machine with four live cells silently pushed the last Launch rows out of the browse
   * list, and the operator would read that as "Lotus forgot my runner". A separate group gives
   * each its own six and lets the section header say where these came from.
   *
   * A cell already on this board is not offered again — adopting it twice would give one tmux
   * session two nodes, and tmux would then size it to the smaller of them.
   */
  const adoptedAlready = new Set(
    nodes
      .map((node) => (typeof node.data?.adoptedPaneId === "string" ? node.data.adoptedPaneId : null))
      .filter((paneId): paneId is string => Boolean(paneId)),
  );
  const adoptItems: SheetItem[] = (hostCells ?? [])
    .filter((cell) => !adoptedAlready.has(cell.paneId))
    .map((cell) => {
      const name = cellLabel(cell);
      // Two cells can be adopted and they do not become the same thing, so the row says which.
      // A `tui` cell becomes a terminal attached to its tmux session; a headless one has no
      // terminal anywhere and becomes its conversation. An operator who presses this expecting a
      // shell and gets a chat box learned the difference at the worst moment.
      const chat = adoptionShapeFor(cell) === "chat";
      return {
        id: `adopt-${cell.paneId}`,
        title: `Adopt ${name}`,
        // What it is, what shape it will take, and where — a cell started from a phone has no
        // other introduction.
        detail: `${cell.provider} · ${chat ? "chat, tanpa terminal" : "terminal"} · ${cell.cwd}${cell.isAlive ? "" : " · berhenti"}`,
        keywords: `adopt adopsi host cell ${cell.provider} ${name} ${cell.paneId} ${cell.cwd} phone hp lotus host${chat ? " chat percakapan headless conversation" : " terminal tmux"}`,
        group: "adopt",
        tag: "AGENT",
        Icon: chat ? MessagesSquare : Bot,
        hue: HUE.agent,
        action: { kind: "custom", run: () => onAdoptCell?.(cell) },
      };
    });

  // One node per issue: a run already on the board is not offered again.
  const onBoard = new Set(
    nodes
      .filter((node) => node.type === "factory")
      .map((node) => `${String(node.data?.repo ?? "").toLowerCase()}#${String(node.data?.issue ?? "")}`),
  );
  // Only live runs: a Stopped or Done run is history, and four of them used to fill the top of
  // every search that happened to share a word with their titles. The repo is said only when the
  // runs come from more than one, and the state rides in a pill rather than in the detail.
  const showRepo = new Set((factoryRuns ?? []).map((run) => run.repo.toLowerCase())).size > 1;
  const factoryItems: SheetItem[] = onAddFactoryRun
    ? (factoryRuns ?? [])
        .filter((run) => !onBoard.has(`${run.repo.toLowerCase()}#${run.issue}`) && !FACTORY_PAST.has(run.statusWord))
        .map((run) => {
          const label = typeof run.issue === "number" ? `#${run.issue}` : run.issue;
          return {
            id: `factory-${run.repo}#${run.issue}`,
            title: `${label} ${run.title}`,
            detail: showRepo ? run.repo : "",
            keywords: `factory run issue ${run.repo} ${run.issue} ${label} ${run.title} ${run.statusWord}`,
            group: "factory",
            tag: "ADD",
            Icon: Factory,
            hue: HUE.accent,
            status: { label: run.statusWord, tone: FACTORY_TONE[run.statusWord] ?? "ok" },
            action: { kind: "custom", run: () => onAddFactoryRun(run) },
          } satisfies SheetItem;
        })
    : [];
  // A run that waits for you, by its verb, whether or not it is on the board: the decision is made
  // in the Dock's run detail, never from the sheet, so the row opens the run there.
  const factoryNextItems: SheetItem[] = onOpenFactoryRun
    ? (factoryRuns ?? [])
        .filter((run) => run.next)
        .map((run) => {
          const label = typeof run.issue === "number" ? `#${run.issue}` : run.issue;
          return {
            id: `factory-next-${run.repo}#${run.issue}`,
            title: `${run.next}: ${label} ${run.title}`,
            detail: `${run.repo} · in the Dock`,
            keywords: `factory run needs you ${run.next} ${run.repo} ${run.issue} ${label} ${run.title}`,
            group: "factory",
            tag: "APP",
            Icon: Factory,
            hue: HUE.warn,
            action: { kind: "custom", run: () => onOpenFactoryRun(run) },
          } satisfies SheetItem;
        })
    : [];

  const taskItems: SheetItem[] = onPlaceTask
    ? (trackerTasks ?? []).map((task) => {
        const where = [task.key, task.workspaceName, task.statusLabel].filter(Boolean).join(" · ");
        return {
          id: `task-${task.workspaceId}:${task.id}`,
          title: task.title,
          detail: task.nodeId ? `${where} · on this canvas` : where,
          keywords: `task tasks from tracker link ${task.key ?? ""} ${task.workspaceName} ${task.statusLabel}`,
          group: "tasks",
          tag: task.nodeId ? "GO" : "ADD",
          Icon: SquareCheckBig,
          hue: HUE.task,
          action: {
            kind: "custom",
            run: () => onPlaceTask(task),
            alt: { run: () => onPlaceTask(task, { openInDock: true }), hint: "open in Tasks" },
          },
        } satisfies SheetItem;
      })
    : [];

  const items: SheetItem[] = CREATE_NODE_ITEMS.map((item) => ({
    id: `create-${item.type}`,
    title: item.title,
    detail: item.detail,
    keywords: `create add new ${item.type}`,
    group: "create",
    tag: "ADD",
    Icon: item.Icon,
    hue: item.hue,
    action: { kind: "command", command: { kind: "create-node", nodeType: item.type } },
  }));

  items.push({
    id: "create-browser",
    title: "Create Browser",
    detail: "Open a standalone browser node",
    keywords: "create add new browser web",
    group: "create",
    tag: "ADD",
    Icon: Globe,
    hue: HUE.accent,
    action: { kind: "command", command: { kind: "create-browser" } },
  });

  if (onOpenCanvases) {
    items.push({
      id: "open-canvases",
      title: "Browse Canvases",
      detail: "Switch projects or create a new canvas",
      keywords: "project canvas switch open browse",
      group: "navigate",
      tag: "APP",
      Icon: LayoutGrid,
      hue: HUE.info,
      action: { kind: "custom", run: onOpenCanvases },
    });
  }

  // Sessions as ⌘K rows. The corner segment answers "what is there right now"; this answers "take
  // me to that one" — typed and filtered, so it is not capped at what fits in a popover.
  //
  // Only sessions whose node is still on the board get a row: both actions act on a node, and a row
  // that could not act would be a dead entry in the palette. Sessions detached from their node get
  // rows when attaching one back exists (Slice 05).
  if (sessions && sessions.length && onDispatchSession && sessionBoard) {
    const dispatch = onDispatchSession;
    const board = sessionBoard;
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const now = Date.now();
    for (const session of sessions) {
      // The label comes from the same plan that decides what the row does, so a session whose node is
      // not on this canvas gets a row too (it used to be skipped from the list entirely).
      const plan = planSessionDispatch(session, board);
      const label = dispatchActionLabel(plan);
      if (!label) continue;
      const node = session.nodeId ? nodeById.get(session.nodeId) : undefined;
      const agentName = typeof node?.data?.name === "string" ? node.data.name : undefined;
      const title = sessionRowTitle(session, agentName);
      items.push({
        id: `resume-session-${session.id}`,
        title: `${label} ${title}`,
        detail: sessionMetaLine(session, now),
        // Indonesian words kept for search only: people type what they are used to.
        keywords: `session conversation sesi ${session.runner} ${agentName ?? ""} ${session.title} open resume buka lanjut`,
        group: "navigate",
        tag: "GO",
        Icon: MessagesSquare,
        hue: HUE.agent,
        action: {
          kind: "custom",
          run: () => dispatch(session),
        },
      });
    }
  }

  if (projects && projects.length && onSelectProject) {
    const select = onSelectProject;
    const recent = buildRecentProjects(projects, { excludeId: activeProjectId });
    const recentIds = new Set(recent.map((r) => r.id));
    const ordered = [
      ...recent.map((r) => ({ id: r.id, name: r.name })),
      ...projects.filter((p) => p.id !== activeProjectId && !recentIds.has(p.id)).map((p) => ({ id: p.id, name: projectDisplayName(p) })),
    ];
    for (const p of ordered) {
      items.push({
        id: `switch-project-${p.id}`,
        title: `Switch to ${p.name}`,
        // EMPTY on purpose. It read "Open this canvas project" on every project, so a list of three
        // projects printed the same sentence three times under three different names — the second
        // line was pure repetition of the first. A row whose detail adds nothing shows no detail;
        // the sheet renders one line for it and reads quieter for the omission.
        detail: "",
        keywords: `${p.name} project switch open`,
        group: "navigate",
        tag: "GO",
        Icon: ArrowLeftRight,
        hue: HUE.info,
        action: { kind: "custom", run: () => select(p.id) },
      });
    }
  }

  if (onOpenSettings) {
    items.push({
      id: "open-settings",
      title: "Open Canvas Settings",
      detail: "Theme, background, and canvas preferences",
      keywords: "settings theme preferences background",
      group: "navigate",
      tag: "APP",
      Icon: SlidersHorizontal,
      hue: HUE.info,
      action: { kind: "custom", run: onOpenSettings },
    });
  }

  if (onOpenAutomation) {
    items.push({
      id: "open-automation",
      title: "Open Automations",
      detail: "Inbox, automations and what was sent, in the Dock",
      keywords: "automation automations inbox review drafts dock",
      group: "navigate",
      tag: "APP",
      Icon: Workflow,
      hue: HUE.info,
      action: { kind: "custom", run: onOpenAutomation },
    });
  }

  if (onNewFactoryRun) {
    items.push({
      id: "new-factory-run",
      title: "New Factory run…",
      detail: "Pick issues and start runs, in the Dock",
      keywords: "factory new run start issue ticket dock",
      group: "navigate",
      tag: "APP",
      Icon: Factory,
      hue: HUE.accent,
      action: { kind: "custom", run: onNewFactoryRun },
    });
  }

  if (onOpenFleet) {
    items.push({
      id: "open-fleet",
      title: "Fleet",
      detail: "Every cell on this canvas as a list, in the Dock",
      keywords: "fleet cells agents list rows",
      group: "navigate",
      tag: "APP",
      Icon: Rows3,
      hue: HUE.info,
      action: { kind: "custom", run: onOpenFleet },
    });
  }

  if (onStopAllSpeech) {
    items.push({
      id: "stop-all-speech",
      title: "Stop All Speech",
      detail: "Silence replies, callouts, and narration",
      keywords: "stop speaking silence mute voice quiet shut up diam",
      group: "navigate",
      tag: "APP",
      Icon: VolumeX,
      hue: HUE.info,
      action: { kind: "custom", run: onStopAllSpeech },
    });
  }

  // A Run Node over the selected runnable nodes (plans/canvas-graph-run). Shown only when the
  // selection holds at least one node that is not already in another run.
  const runMembers = runMembersFromSelection(nodes);
  if (runMembers.length > 0) {
    items.push({
      id: "create-run-from-selection",
      title: "New Run from Selection",
      detail: `${runMembers.length} node${runMembers.length === 1 ? "" : "s"} · runs only these`,
      keywords: "new run graph run selection group start workflow",
      group: "selection",
      tag: "ADD",
      Icon: Play,
      hue: HUE.accent,
      action: { kind: "command", command: { kind: "create-run", memberIds: runMembers } },
    });
  }

  const selected = nodes.find((node) => node.selected);
  if (selected) {
    const label = nodeLabel(selected);
    items.push({
      id: `focus-selected-${selected.id}`,
      title: "Focus Selected Node",
      detail: label,
      keywords: `focus selected ${selected.type ?? "node"} ${label}`,
      group: "selection",
      tag: "NODE",
      Icon: Crosshair,
      hue: HUE.accent,
      action: { kind: "command", command: { kind: "focus-node", nodeId: selected.id } },
    });
    items.push({
      id: `close-selected-${selected.id}`,
      title: "Close Selected Node",
      detail: label,
      keywords: `close delete remove selected ${selected.type ?? "node"} ${label}`,
      group: "selection",
      tag: "NODE",
      Icon: Trash2,
      hue: HUE.danger,
      action: { kind: "command", command: { kind: "close-node", nodeId: selected.id } },
      tone: "danger",
    });
    if (selected.type === "task") {
      items.push({
        id: `dispatch-selected-single-${selected.id}`,
        title: "Dispatch Selected Task",
        detail: "Run with one agent",
        keywords: `dispatch run task single ${label}`,
        group: "selection",
        tag: "NODE",
        Icon: Send,
        hue: HUE.task,
        action: { kind: "command", command: { kind: "dispatch-task", nodeId: selected.id, mode: "single" } },
      });
      items.push({
        id: `dispatch-selected-team-${selected.id}`,
        title: "Dispatch Selected Task with Team",
        detail: "Coordinate through the team path",
        keywords: `dispatch run task team ${label}`,
        group: "selection",
        tag: "NODE",
        Icon: Users,
        hue: HUE.agent,
        action: { kind: "command", command: { kind: "dispatch-task", nodeId: selected.id, mode: "team" } },
      });
    }
    if (selected.type === "browser") {
      items.push({
        id: `recover-browser-${selected.id}`,
        title: "Recover Selected Browser",
        detail: label,
        keywords: `recover reconnect retry browser web ${label}`,
        group: "selection",
        tag: "NODE",
        Icon: RotateCcw,
        hue: HUE.accent,
        action: { kind: "command", command: { kind: "recover-browser", nodeId: selected.id } },
      });
    }
    if (selected.type === "terminal") {
      items.push({
        id: `recover-terminal-${selected.id}`,
        title: "Recover Selected Terminal",
        detail: label,
        keywords: `recover restart terminal pty runtime ${label}`,
        group: "selection",
        tag: "NODE",
        Icon: RotateCcw,
        hue: HUE.accent,
        action: { kind: "command", command: { kind: "recover-terminal", nodeId: selected.id } },
      });
      items.push({
        id: `toggle-browser-${selected.id}`,
        title: "Toggle Browser for Selected Terminal",
        detail: label,
        keywords: `browser web terminal toggle ${label}`,
        group: "selection",
        tag: "NODE",
        Icon: Globe,
        hue: HUE.info,
        action: { kind: "command", command: { kind: "toggle-browser", terminalId: selected.id } },
      });
    }
  }

  for (const node of nodes.slice(0, 40)) {
    const label = nodeLabel(node);
    items.push({
      id: `focus-${node.id}`,
      title: `Focus ${label}`,
      detail: `${node.type ?? "node"} node`,
      keywords: `focus find node ${node.type ?? "node"} ${label}`,
      group: "navigate",
      tag: "GO",
      Icon: Crosshair,
      hue: HUE.info,
      action: { kind: "command", command: { kind: "focus-node", nodeId: node.id } },
    });
  }

  // Stable group ordering: keep each item's original relative order within its group
  // (recent-project ordering, node order) while sectioning the list visually.
  return [...launchItems, ...adoptItems, ...factoryNextItems, ...factoryItems, ...taskItems, ...items].sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]);
}
