"use client";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Bot, CircleCheck, Factory, Inbox, Layers, Zap } from "lucide-react";
import { formatWaiting, NEEDS_YOU_SOURCE_LABEL, type NeedsYouEntry, type NeedsYouSource } from "../../../services/needs-you-queue";
import { DockAppFrame, DockStatus } from "../DockAppFrame";
import { DockFind } from "../DockFind";
import { DockEmpty, DockGroup } from "../DockList";
import { DockScope, type DockScopeItem } from "../DockScope";

interface Props {
  /** The one Needs-you queue (S5): agents and the Dock apps' asks, oldest first. */
  entries: readonly NeedsYouEntry[];
  /** An agent's card: the Dock steps aside and the camera flies to its node. */
  onFocusAgent: (nodeId: string) => void;
}

type InboxScope = "all" | NeedsYouSource;

const SOURCE_ICON: Record<NeedsYouSource, ReactNode> = {
  agent: <Bot size={13} strokeWidth={1.9} aria-hidden />,
  automation: <Zap size={13} strokeWidth={1.9} aria-hidden />,
  factory: <Factory size={13} strokeWidth={1.9} aria-hidden />,
  task: <CircleCheck size={13} strokeWidth={1.9} aria-hidden />,
};

/** The scope menu's order: the same order as the Dock's app row. */
const SOURCES: readonly NeedsYouSource[] = ["agent", "automation", "factory", "task"];
const SCOPE_LABEL: Record<InboxScope, string> = { all: "Everything", agent: "Agents", automation: "Automation", factory: "Factory", task: "Tasks" };

const sourceOf = (entry: NeedsYouEntry): NeedsYouSource => entry.source ?? "agent";

/**
 * The Dock's Inbox in the one Dock frame: everything that waits for the user, as cards.
 *
 * Each card says where the ask comes from, what it waits for, and one "Open" — the same move the
 * old card made (an agent: the Dock steps aside and the camera flies to it; anything else opens
 * where it is answered). No inline approve: the user turned down busy rails, and answering happens
 * where the ask lives. There is no Done list today, so there is no Needs you / Done switch either.
 */
export function DockInboxView({ entries, onFocusAgent }: Props) {
  const [scope, setScope] = useState<InboxScope>("all");
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  const counts = useMemo(() => {
    const byScope: Record<InboxScope, number> = { all: entries.length, agent: 0, automation: 0, factory: 0, task: 0 };
    for (const entry of entries) byScope[sourceOf(entry)] += 1;
    return byScope;
  }, [entries]);

  const needle = query.trim().toLowerCase();
  const shown = entries.filter((entry) => {
    if (scope !== "all" && sourceOf(entry) !== scope) return false;
    if (!needle) return true;
    return `${entry.name} ${entry.headline ?? ""} ${NEEDS_YOU_SOURCE_LABEL[sourceOf(entry)]}`.toLowerCase().includes(needle);
  });

  const scopeItem = (id: InboxScope, icon: ReactNode): DockScopeItem => ({ id, label: SCOPE_LABEL[id], count: counts[id], icon, onSelect: () => setScope(id) });

  // The newest ask is the one that has waited least.
  const waits = shown.map((entry) => entry.waitingMs).filter((ms): ms is number => ms !== undefined);
  const newest = waits.length ? formatWaiting(Math.min(...waits)) : "";
  const status = shown.length === 0 ? "Nothing waiting" : `${shown.length} waiting${newest ? ` · newest ${newest} ago` : ""}`;

  const focusFirstCard = () => listRef.current?.querySelector<HTMLButtonElement>(".dock-ask-open")?.focus();

  return (
    <div className="dock-small dock-inbox" ref={listRef}>
      <DockAppFrame
        title="Inbox"
        scope={
          <DockScope
            label={SCOPE_LABEL[scope]}
            count={counts[scope]}
            selectedId={scope}
            sections={[
              { items: [scopeItem("all", <Layers size={13} strokeWidth={1.9} />)] },
              { title: "By source", items: SOURCES.map((source) => scopeItem(source, SOURCE_ICON[source])) },
            ]}
          />
        }
        find={<DockFind value={query} onChange={setQuery} placeholder="Search the inbox…" onArrowDown={focusFirstCard} />}
        status={<DockStatus live={entries.length > 0}>{status}</DockStatus>}
      >
        {shown.length === 0 ? (
          <DockEmpty
            icon={<Inbox size={22} strokeWidth={1.6} />}
            title={entries.length === 0 ? "Nothing needs you" : "Nothing here matches"}
            hint={entries.length === 0 ? "Agents, runs and automations that wait for you show up here." : undefined}
          />
        ) : (
          <DockGroup title="Needs you" count={shown.length}>
            {shown.map((entry) => (
              <InboxCard key={`${sourceOf(entry)}:${entry.id}`} entry={entry} onFocusAgent={onFocusAgent} />
            ))}
          </DockGroup>
        )}
      </DockAppFrame>
    </div>
  );
}

function InboxCard({ entry, onFocusAgent }: { entry: NeedsYouEntry; onFocusAgent: (nodeId: string) => void }) {
  const source = sourceOf(entry);
  const tag = NEEDS_YOU_SOURCE_LABEL[source];
  const question = entry.headline ?? (source === "agent" ? "Waiting for your answer" : "Waiting for you");
  const waited = formatWaiting(entry.waitingMs);
  const open = source === "agent" ? () => onFocusAgent(entry.id) : () => entry.onOpen?.();
  return (
    <article className="dock-ask" data-source={source} aria-label={`${tag}: ${entry.name}`}>
      <div className="dock-ask-src">
        {SOURCE_ICON[source]}
        <span className="dock-ask-from">
          {tag} · {entry.name}
        </span>
        {waited ? <span className="dock-ask-age">{waited}</span> : null}
      </div>
      <p className="dock-ask-q">{question}</p>
      <div className="dock-ask-acts">
        <button
          type="button"
          className="dock-ask-open"
          aria-label={`Open ${entry.name}, ${tag}${waited ? `, waiting ${waited}` : ""}`}
          onClick={open}
          onKeyDown={moveBetweenCards}
        >
          Open
        </button>
      </div>
    </article>
  );
}

/** ↑/↓ walk the cards' Open buttons, as they walk rows in the other Dock apps. */
function moveBetweenCards(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const list = event.currentTarget.closest(".dock-list");
  if (!list) return;
  const buttons = [...list.querySelectorAll<HTMLButtonElement>(".dock-ask-open")];
  const next = buttons[buttons.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
}
