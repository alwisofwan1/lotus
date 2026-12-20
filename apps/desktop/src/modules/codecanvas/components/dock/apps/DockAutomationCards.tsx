"use client";
import { useState, type KeyboardEvent } from "react";
import { CalendarClock, GitPullRequest, MessageCircleQuestion } from "lucide-react";

import { formatShortWhen, isAsk, previewLine, rowStatus, type AutomationClient, type AutomationDraft } from "@/modules/automation";

/**
 * One waiting item in Today's "Needs you" group, drawn like the mockup's Inbox card: where it came
 * from, what it asks, one status in words, and the actions that need no reading first. Anything
 * that does — a review's findings, a result's text — opens in the detail, where the full card is.
 *
 * Every action here is the same client call the full card makes, so it waits in the outbox
 * (Undo after Send) exactly like one pressed there. A review is never sent from here: its Send
 * needs the preview of where it goes (AGENTS.md › Local Contracts), so it opens instead.
 */
export function WaitingCard({
  item,
  client,
  automationName,
  channelName,
  older,
  editedText,
  selected,
  onOpen,
}: {
  item: AutomationDraft;
  client: AutomationClient;
  automationName?: string;
  channelName: (id: string) => string;
  older: boolean;
  /** A result's text as edited in its detail; Post sends that. */
  editedText?: string;
  selected: boolean;
  onOpen: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asking = isAsk(item);
  const review = item.kind === "pr_review";
  const Icon = asking ? MessageCircleQuestion : review ? GitPullRequest : CalendarClock;
  const status = rowStatus(item, { channelName, older });
  const where = item.content ? `${item.content.repo}#${item.content.number}` : item.result?.channel ? `#${channelName(item.result.channel)}` : null;
  const source = [automationName, where].filter(Boolean).join(" · ") || item.subject;
  const title = asking ? previewLine(item.ask?.question ?? "", 160) || item.subject : item.subject;
  const sending = item.status === "sending";
  const locked = busy || sending;

  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    work()
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const discard = () => act(() => client.discardDraft(item.id));

  const choices = asking && !item.ask?.answer?.failedRunId ? (item.ask?.choices ?? []) : [];
  const channel = item.result?.channel ?? null;

  return (
    <article className="dock-au-card" data-tone={status.tone} data-selected={selected || undefined} aria-label={source}>
      <button type="button" className="dock-row-main dock-au-card-open" onClick={onOpen} onKeyDown={moveBetweenRows}>
        <span className="dock-au-card-src">
          <Icon size={13} strokeWidth={1.8} aria-hidden />
          <span className="dock-au-card-source">{source}</span>
          <time dateTime={new Date(item.createdAtMs).toISOString()}>{formatShortWhen(item.createdAtMs)}</time>
        </span>
        <span className="dock-au-card-q">{title}</span>
        <span className="dock-au-card-status">{status.text}</span>
      </button>
      {error ? (
        <p className="dock-au-card-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dock-au-card-acts">
        {asking ? (
          choices.length > 0 ? (
            <>
              {choices.slice(0, 3).map((choice, i) => (
                <button
                  key={`${i}-${choice}`}
                  type="button"
                  className="dock-au-btn"
                  data-go={i === 0 || undefined}
                  disabled={locked}
                  onClick={() => act(() => client.answerAsk(item.id, choice, ""))}
                >
                  {choice}
                </button>
              ))}
              <button type="button" className="dock-au-btn" data-quiet onClick={onOpen}>
                {choices.length > 3 ? "More…" : "Add a note"}
              </button>
            </>
          ) : (
            <button type="button" className="dock-au-btn" data-go onClick={onOpen}>
              {item.ask?.answer?.failedRunId ? "Send again" : "Answer"}
            </button>
          )
        ) : review ? (
          <>
            <button type="button" className="dock-au-btn" data-go onClick={onOpen}>
              Review
            </button>
            <button type="button" className="dock-au-btn" disabled={locked} onClick={discard}>
              Discard
            </button>
          </>
        ) : channel ? (
          <>
            <button type="button" className="dock-au-btn" data-go disabled={locked} onClick={() => act(() => client.sendResult(item.id, editedText ?? null))}>
              Post to #{channelName(channel)}
            </button>
            <button type="button" className="dock-au-btn" onClick={onOpen}>
              Edit first
            </button>
            <button type="button" className="dock-au-btn" data-quiet disabled={locked} onClick={discard}>
              Discard
            </button>
          </>
        ) : (
          <button type="button" className="dock-au-btn" data-go onClick={onOpen}>
            Open
          </button>
        )}
      </div>
    </article>
  );
}

/** ↑/↓ from a card move to the row or card above or below, as they do from a DockRow. */
function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const list = event.currentTarget.closest(".dock-list");
  if (!list) return;
  const rows = [...list.querySelectorAll<HTMLElement>(".dock-row-main")];
  const next = rows[rows.indexOf(event.currentTarget) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}
