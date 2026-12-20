"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Node } from "@xyflow/react";
import { Bot, Crosshair, Pencil, Plus, X } from "lucide-react";
import { useAgentStatusSnapshots } from "../../../hooks/useAgentStatusSnapshots";
import { agentHeadlineStore, type AgentHeadlineStore } from "../../../services/agent-headline-store";
import type { AgentStatusRegistry } from "../../../services/agent-status-registry";
import { fleetSections, FLEET_SECTION_TITLE } from "../../../services/canvas-fleet-sections";
import { isCanvasNavigatorType } from "../../../services/canvas-node-view";
import { formatWaiting, NEEDS_YOU_SOURCE_LABEL, type NeedsYouEntry } from "../../../services/needs-you-queue";
import { normalizeTerminalLabel, TERMINAL_LABEL_MAX_LENGTH } from "../../../services/terminal/terminal-node-identity";
import { FLEET_TICK_MS } from "../../CanvasFleetPanel";
import { DockAppFrame, DockPrimaryButton, DockStatus } from "../DockAppFrame";
import { DockFind } from "../DockFind";
import { DockEmpty, DockGroup, DockRow, focusFirstDockRow } from "../DockList";
import { DockScope } from "../DockScope";
import { agentsGroups, IDLE_PILL, type AgentsRow, type AgentsScope } from "./dock-agents-model";

export interface DockAgentsViewProps {
  nodes: Node[];
  /** The node being looked at, so its row reads as current. */
  heroId?: string | null;
  /** Fly to the node; the pressed row travels along so the caller can blur it if focus fails. */
  onFocusNode: (nodeId: string, source?: HTMLElement | null) => void;
  onCloseNode: (nodeId: string) => void;
  onRenameNode?: (nodeId: string, label: string) => void;
  /** Puts a terminal on the board: the app bar's one action. */
  onAddTerminal?: () => void;
  /** The one Needs-you queue (S5): blocked agents, plus the Dock apps' asks. */
  needsYou: readonly NeedsYouEntry[];
  /** Injected for tests; production uses the process-wide stores. */
  registry?: AgentStatusRegistry;
  headlines?: AgentHeadlineStore;
  now?: () => number;
}

const SCOPE_LABEL: Record<AgentsScope, string> = { all: "This board", ...FLEET_SECTION_TITLE };

/** The row button that was pressed, so the caller can blur it when the node takes no focus. */
/**
 * Agents in the one Dock frame: every cell on this board, once. Who waits for you comes first (the
 * same queue as the Inbox), then who works, then who rests; cells with no live state (notes, plans)
 * keep their family. A row press flies to its node, as the Fleet rail does; focus, rename (terminals)
 * and close sit on the row's hover.
 */
export function DockAgentsView({
  nodes,
  heroId,
  onFocusNode,
  onCloseNode,
  onRenameNode,
  onAddTerminal,
  needsYou,
  registry,
  headlines = agentHeadlineStore,
  now = Date.now,
}: DockAgentsViewProps) {
  const live = useAgentStatusSnapshots(registry);
  useSyncExternalStore(
    (onChange) => headlines.subscribe(onChange),
    () => headlines.version(),
    () => 0,
  );
  // Held in state, not read during render (react-hooks/purity); the same 5s tick as the Fleet rail.
  const [tick, setTick] = useState(() => now());
  useEffect(() => {
    const id = setInterval(() => setTick(now()), FLEET_TICK_MS);
    return () => clearInterval(id);
  }, [now]);

  const [scope, setScope] = useState<AgentsScope>("all");
  const [query, setQuery] = useState("");
  const [rename, setRename] = useState<{ id: string; draft: string; error: string | null } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const sections = fleetSections(nodes, live, (id) => headlines.get(id), tick);
  const groups = agentsGroups(sections, live, tick, scope, query);
  const cells = nodes.filter((node) => isCanvasNavigatorType(node.type));
  const countOf = (id: AgentsScope) => (id === "all" ? cells.length : (sections.find((section) => section.id === id)?.rows.length ?? 0));
  const needle = query.trim().toLowerCase();
  // Blocked agents belong to the agent family; the other apps' asks only show with everything.
  const waiting = needsYou.filter((entry) => {
    const source = entry.source ?? "agent";
    if (scope !== "all" && !(scope === "agents" && source === "agent")) return false;
    return !needle || `${entry.name} ${entry.headline ?? ""}`.toLowerCase().includes(needle);
  });
  const working = groups.find((group) => group.id === "working")?.rows.length ?? 0;
  const terminalIds = new Set(cells.filter((node) => node.type === "terminal").map((node) => node.id));

  const rowFor = (row: AgentsRow) => {
    if (rename?.id === row.id) {
      return (
        <form
          key={row.id}
          className="dock-row dock-agents-rename"
          onSubmit={(event) => {
            event.preventDefault();
            const next = normalizeTerminalLabel(rename.draft);
            if (!next) {
              setRename({ ...rename, error: "Enter a terminal name" });
              return;
            }
            onRenameNode?.(row.id, next);
            setRename(null);
          }}
        >
          <span className="dock-row-lead">
            <span className="dock-agents-dot" data-status={row.status} aria-hidden />
          </span>
          <input
            autoFocus
            aria-label="Terminal name"
            aria-invalid={rename.error ? true : undefined}
            title={rename.error ?? undefined}
            value={rename.draft}
            maxLength={TERMINAL_LABEL_MAX_LENGTH}
            spellCheck={false}
            onChange={(event) => setRename({ id: row.id, draft: event.target.value, error: null })}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape") {
                event.preventDefault();
                setRename(null);
              }
            }}
          />
        </form>
      );
    }
    const pill = row.status ? IDLE_PILL[row.status] : undefined;
    return (
      <DockRow
        key={row.id}
        lead={<span className="dock-agents-dot" data-status={row.status} aria-hidden />}
        title={row.detail ? `${row.label} — ${row.detail}` : row.label}
        // The runner is already the title's second half when nothing more telling is known.
        meta={[row.runner === row.detail ? "" : row.runner, row.state].filter(Boolean).join(" · ") || undefined}
        side={
          <>
            {pill ? <span className="dock-agents-pill" data-status={row.status}>{pill}</span> : null}
            {row.since ? <span>{row.since}</span> : null}
          </>
        }
        selected={row.id === heroId}
        onOpen={(target) => onFocusNode(row.id, target)}
        hoverActions={
          <>
            <IconButton label={`Focus ${row.label}`} onClick={(target) => onFocusNode(row.id, target)}>
              <Crosshair size={13} strokeWidth={1.9} aria-hidden />
            </IconButton>
            {terminalIds.has(row.id) && onRenameNode ? (
              <IconButton label={`Rename ${row.label}`} onClick={() => setRename({ id: row.id, draft: row.label, error: null })}>
                <Pencil size={12} strokeWidth={1.9} aria-hidden />
              </IconButton>
            ) : null}
            <IconButton label={`Close ${row.label}`} onClick={() => onCloseNode(row.id)}>
              <X size={13} strokeWidth={1.9} aria-hidden />
            </IconButton>
          </>
        }
      />
    );
  };

  const empty = cells.length === 0 && needsYou.length === 0;
  return (
    <div className="dock-small dock-agents" ref={rootRef}>
      <DockAppFrame
        title="Agents"
        scope={
          <DockScope
            label={SCOPE_LABEL[scope]}
            count={countOf(scope)}
            selectedId={scope}
            sections={[
              { items: [{ id: "all", label: SCOPE_LABEL.all, count: countOf("all"), icon: <Bot size={13} strokeWidth={1.9} />, onSelect: () => setScope("all") }] },
              {
                title: "Only",
                items: (["agents", "windows", "cards"] as const).map((id) => ({ id, label: SCOPE_LABEL[id], count: countOf(id), icon: null, onSelect: () => setScope(id) })),
              },
            ]}
          />
        }
        actions={onAddTerminal ? <DockPrimaryButton icon={<Plus size={14} strokeWidth={2} aria-hidden />} label="New terminal" onClick={onAddTerminal} /> : null}
        find={<DockFind value={query} onChange={setQuery} placeholder="Search agents…" onArrowDown={() => focusFirstDockRow(rootRef.current?.querySelector(".dock-find") ?? null)} />}
        status={<DockStatus live={working > 0}>{`${working} working · ${needsYou.length} wait`}</DockStatus>}
      >
        {empty ? (
          <DockEmpty
            icon={<Bot size={22} strokeWidth={1.6} />}
            title="Nothing on this canvas yet."
            action={onAddTerminal ? <DockPrimaryButton label="New terminal" onClick={onAddTerminal} /> : undefined}
          />
        ) : null}
        {waiting.length > 0 ? (
          <DockGroup title="Needs you" count={waiting.length}>
            {waiting.map((entry) => (
              <NeedsYouRow key={`${entry.source ?? "agent"}:${entry.id}`} entry={entry} heroId={heroId} onFocusNode={onFocusNode} />
            ))}
          </DockGroup>
        ) : null}
        {groups.map((group) => (
          <DockGroup key={group.id} title={group.title} count={group.rows.length}>
            {group.rows.map(rowFor)}
          </DockGroup>
        ))}
        {!empty && waiting.length === 0 && groups.length === 0 ? <DockEmpty title="Nothing here matches" /> : null}
      </DockAppFrame>
    </div>
  );
}

/** A waiting agent flies to its node; another app's ask opens where it is answered (S5). */
function NeedsYouRow({ entry, heroId, onFocusNode }: { entry: NeedsYouEntry; heroId?: string | null; onFocusNode: DockAgentsViewProps["onFocusNode"] }) {
  const source = entry.source ?? "agent";
  const waited = formatWaiting(entry.waitingMs);
  const opens = source !== "agent" && entry.onOpen;
  return (
    <DockRow
      lead={<span className="dock-agents-dot" data-status="needs-you" aria-hidden />}
      title={entry.headline ? `${entry.name} — ${entry.headline}` : entry.name}
      meta={opens ? `${NEEDS_YOU_SOURCE_LABEL[source]} · opens in the Dock` : "Waiting for your answer"}
      side={
        <>
          <span className="dock-agents-pill" data-status="needs-you">Needs you</span>
          {waited ? <span>{waited}</span> : null}
        </>
      }
      selected={entry.id === heroId}
      onOpen={(target) => (opens ? entry.onOpen?.() : onFocusNode(entry.id, target))}
    />
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: (target: HTMLElement) => void; children: ReactNode }) {
  return (
    <button type="button" className="dock-icon-btn" aria-label={label} title={label} onClick={(event) => onClick(event.currentTarget)}>
      {children}
    </button>
  );
}
