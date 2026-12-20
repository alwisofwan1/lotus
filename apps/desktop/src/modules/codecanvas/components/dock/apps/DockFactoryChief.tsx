"use client";
import { useMemo } from "react";
import { Eye } from "lucide-react";
import {
  factoryAcceptSpecChange,
  factoryDeclineSpecChange,
  factoryEditDraft,
  factorySendAll,
  factorySendDraft,
  factorySetFeedbackLabel,
  factorySetSlackIdentity,
  factoryStartRound,
} from "@/lib/tauri/graph-run";
import {
  factoryRefLabel,
  factoryRowKey,
  type FactoryChiefHandlers,
  type FactoryChiefInbox,
  type FactoryChiefItem,
  type FactoryRunActions,
} from "@/modules/factory";
import { DockEmpty, DockGroup, DockRow } from "../DockList";
import { DockFactoryLead } from "./DockFactoryParts";

/** A Chief item's key in the Dock: the same run can raise more than one signal. */
export const chiefItemKey = (item: Pick<FactoryChiefItem, "key" | "signal">) => `${item.key}:${item.signal}`;

/**
 * What the Chief of Staff's buttons call in the Dock, the same set the full Factory page passes:
 * each is the user's click, and the ones that need a run's detail open it over the list.
 */
export function useDockChiefHandlers(actions: FactoryRunActions, onOpenRun: (key: string) => void): FactoryChiefHandlers {
  return useMemo(
    () => ({
      actions,
      onOpenRun,
      onOpenWorktree: actions.openWorktree,
      onSetFeedbackLabel: factorySetFeedbackLabel,
      onStartRound: factoryStartRound,
      onAcceptSpecChange: factoryAcceptSpecChange,
      onDeclineSpecChange: factoryDeclineSpecChange,
      onEditDraft: factoryEditDraft,
      onSendDraft: factorySendDraft,
      onSendAll: factorySendAll,
      onSetSlackIdentity: factorySetSlackIdentity,
    }),
    [actions, onOpenRun],
  );
}

/** The Chief of Staff's inbox as Dock rows: what needs you, then the runs it only watches. */
export function DockFactoryChiefList({
  inbox,
  query,
  selected,
  onOpenItem,
  onOpenRun,
}: {
  inbox: FactoryChiefInbox;
  query: string;
  selected: string | null;
  onOpenItem: (key: string) => void;
  onOpenRun: (key: string) => void;
}) {
  const needle = query.trim().toLowerCase();
  const keep = (text: string) => !needle || text.toLowerCase().includes(needle);
  const needsYou = inbox.needsYou.filter((item) => keep(`${factoryRefLabel(item.row.issue)} ${item.row.title} ${item.reason} ${item.row.repo}`));
  const watching = inbox.watching.filter((row) => keep(`${factoryRefLabel(row.issue)} ${row.title} ${row.repo}`));
  if (inbox.needsYou.length === 0 && inbox.watching.length === 0) {
    return <DockEmpty icon={<Eye size={22} strokeWidth={1.6} />} title="Nothing to watch" hint="The Chief of Staff looks at every Factory Run once a minute." />;
  }
  if (needsYou.length === 0 && watching.length === 0) return <DockEmpty title="No match" hint="Nothing in the Chief of Staff matches the search." />;
  return (
    <>
      <DockGroup title="Needs you" count={needsYou.length}>
        {needsYou.length === 0 ? <p className="dock-fa-quiet">Nothing needs you.</p> : null}
        {needsYou.map((item) => (
          <DockRow
            key={chiefItemKey(item)}
            lead={<DockFactoryLead group="needs-you" />}
            title={`${factoryRefLabel(item.row.issue)} · ${item.row.title}`}
            meta={
              <>
                <span className="dock-fa-meta-part">{item.reason}</span>
                <span className="dock-fa-meta-part">{item.row.repo}</span>
              </>
            }
            selected={selected === chiefItemKey(item)}
            onOpen={() => onOpenItem(chiefItemKey(item))}
          />
        ))}
      </DockGroup>
      {watching.length > 0 ? (
        <DockGroup title="Nothing to do" count={watching.length}>
          {watching.map((row) => (
            <DockRow
              key={row.id}
              lead={<DockFactoryLead group={row.group} />}
              title={`${factoryRefLabel(row.issue)} · ${row.title}`}
              meta={<span className="dock-fa-meta-part">{row.repo}</span>}
              onOpen={() => onOpenRun(factoryRowKey(row))}
            />
          ))}
        </DockGroup>
      ) : null}
    </>
  );
}
