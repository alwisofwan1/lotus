"use client";
import type { KeyboardEvent, ReactNode } from "react";

import {
  AnsweredAsks,
  AskCard,
  DraftCard,
  isAsk,
  requesterLabel,
  ResultCard,
  ReviewRoom,
  RunThread,
  SentReviews,
  shortPr,
  type AutomationClient,
  type AutomationDraft,
  type AutomationRun,
} from "@/modules/automation";

import type { DoneItem } from "./dock-automation-model";

/**
 * The detail pages of the Dock's Automation app: one waiting item read in full (the same cards the
 * full surface's reader uses), and one finished item. The frame draws Back; these draw the item.
 */

/** Esc inside a text field stays with the field: it must not step back and drop what was typed. */
export function DetailKeys({ children }: { children: ReactNode }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    if ((event.target as HTMLElement).closest("input, textarea, select, details[open], [contenteditable='true']")) event.stopPropagation();
  };
  return (
    <div className="dock-au-page" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

/** A PR review's run is working on this PR again (Review again), so its room says so. */
export function roomRunning(runs: readonly AutomationRun[], d: AutomationDraft): boolean {
  return runs.some(
    (r) =>
      r.automationId === d.automationId &&
      (r.status === "running" || r.status === "queued") &&
      r.key.toLowerCase().startsWith(`${d.content?.repo.toLowerCase()}#${d.content?.number}@`),
  );
}

export function WaitingReader({
  item,
  siblings,
  client,
  runs,
  automationName,
  account,
  channels,
  users,
  newerAtMs,
  editedText,
  onTextChange,
  onOpenSibling,
}: {
  item: AutomationDraft;
  /** The PR reviews the same Slack request asked for, this one included (empty when none). */
  siblings: readonly AutomationDraft[];
  client: AutomationClient;
  runs: readonly AutomationRun[];
  automationName?: string;
  account?: string | null;
  channels: ReadonlyMap<string, string>;
  users: ReadonlyMap<string, string>;
  newerAtMs?: number;
  editedText?: string;
  onTextChange: (text: string) => void;
  onOpenSibling: (id: string) => void;
}) {
  return (
    <div className="au-triage-reader dock-au-reader">
      {isAsk(item) ? (
        <AskCard key={item.id} ask={item} client={client} />
      ) : item.kind === "pr_review" ? (
        <DraftCard
          key={item.id}
          draft={item}
          client={client}
          automationName={automationName}
          account={account}
          channelName={item.slack ? channels.get(item.slack.channel) : undefined}
          requester={item.slack ? requesterLabel(item.slack, users) : undefined}
          siblings={siblings.map((d) => ({ id: d.id, label: shortPr(d), verdict: d.content?.reply?.verdict }))}
          onOpenSibling={onOpenSibling}
          quiet
        />
      ) : (
        <ResultCard
          key={item.id}
          result={item}
          client={client}
          channelName={item.result?.channel ? channels.get(item.result.channel) : undefined}
          newerAtMs={newerAtMs}
          text={editedText}
          onTextChange={onTextChange}
        />
      )}
      {isAsk(item) ? null : <RunThread key={`thread-${item.runId}`} client={client} runId={item.runId} kind={item.kind} />}
      {item.kind === "pr_review" ? <ReviewRoom key={`room-${item.id}`} draft={item} client={client} running={roomRunning(runs, item)} defaultOpen /> : null}
    </div>
  );
}

export function DoneReader({
  done,
  client,
  runs,
  channelName,
}: {
  done: DoneItem;
  client: AutomationClient;
  runs: readonly AutomationRun[];
  channelName: (id: string) => string;
}) {
  const { item } = done;
  return (
    <div className="au-triage-reader dock-au-reader">
      {done.kind === "sent" ? (
        <SentReviews sent={[item]} channelName={channelName} client={client} running={(d) => roomRunning(runs, d)} />
      ) : done.kind === "answered" ? (
        <AnsweredAsks answered={[item]} />
      ) : (
        <>
          <ResultCard key={item.id} result={item} client={client} />
          <RunThread key={`thread-${item.runId}`} client={client} runId={item.runId} kind={item.kind} />
        </>
      )}
    </div>
  );
}
