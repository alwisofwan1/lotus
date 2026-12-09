"use client";
import { useContext, useState, type CSSProperties, type MouseEvent } from "react";
import { openLink } from "@/lib/link-router";
import { briefSides, briefWeekday, coverPalette, roman, startItem, type BriefItem, type MorningBrief as Brief } from "../../domain/morning-brief";
import { FileLinksContext } from "../ChatFiles";
import { TurnActionsContext } from "../ChatTurnActions";

/** Asks the shell to open Tasks on one task (#388); WorkspaceShellPage listens. */
export const OPEN_TASK_EVENT = "lotus:open-task";
/**
 * Asks the shell to open a Chat thread from anywhere, the canvas route included; no `threadId`
 * opens LotusBot. WorkspaceShellPage listens.
 */
export const OPEN_THREAD_EVENT = "lotus:open-chat-thread";
export interface OpenThreadDetail {
  threadId?: string;
}

/** Asks the shell to show a terminal pane in Code, or the canvas it is on (#400). */
export const OPEN_PANE_EVENT = "lotus:open-pane";
export interface OpenPaneDetail {
  paneId: string;
  surface?: string | null;
}

export interface OpenTaskDetail {
  taskId: string;
  workspaceId?: string | null;
}

/** Rows shown before "Show N more": a brief is read at a glance, not scrolled. */
export const ROWS_SHOWN = 6;

const SECTION_NAME: Record<BriefItem["section"], string> = {
  review: "PRs waiting for your review",
  waiting: "Agents waiting for you",
  in_review: "Tasks in review",
};

/** The age of an item in a few words: "40 min", "3 h", "2 days". */
function age(since: number | null | undefined, at: number): string | null {
  if (!since) return null;
  const minutes = Math.max(0, Math.round((at - since) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}

/** "3 new", "2 still waiting", or both. */
export function captionCount(brief: Brief): string {
  const parts = [brief.newCount > 0 ? `${brief.newCount} new` : null, brief.againCount > 0 ? `${brief.againCount} still waiting` : null];
  return parts.filter(Boolean).join(", ");
}

export function coverStyle(at: number): CSSProperties {
  const { blots, ground } = coverPalette(at);
  const layers = blots.map((b) => `radial-gradient(58% 72% at ${b.x}% ${b.y}%, hsl(${b.hue} ${b.sat}% ${b.light}%) 0%, transparent 62%)`);
  return { background: [...layers, ground].join(", ") };
}

/**
 * The morning summary as a cover (#388, mockups/lotusbot-morning-brief.html, direction B): the
 * day's title over a generated picture, the date and time standing at its sides, one "Start
 * here" box with a sticker that opens the item to do first, and the rest as a short list. Every
 * row opens its item: a PR in Lotus Browser, a chat in Chat, a task in Tasks.
 */
export function MorningBrief({
  brief,
  automation,
  onOpenThread,
  onOpened,
}: {
  brief: Brief;
  automation: string;
  /** Outside a chat (the sheet over the window) there is no turn context to open a thread with. */
  onOpenThread?: (threadId: string) => void;
  /** After any item opened: the sheet closes itself. */
  onOpened?: () => void;
}) {
  const links = useContext(FileLinksContext);
  const actions = useContext(TurnActionsContext);
  const sides = briefSides(brief.at);
  const first = startItem(brief);
  const rest = brief.items.filter((i) => i !== first);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rest : rest.slice(0, ROWS_SHOWN);

  const open = (item: BriefItem, event?: MouseEvent) => {
    if (item.open.kind === "url") {
      void openLink(item.open.target, { click: event?.nativeEvent ?? null, here: links?.browse });
    } else if (item.open.kind === "thread") {
      (onOpenThread ?? actions?.open)?.(item.open.target);
    } else if (item.open.kind === "pane") {
      window.dispatchEvent(new CustomEvent<OpenPaneDetail>(OPEN_PANE_EVENT, { detail: { paneId: item.open.target, surface: item.open.workspace } }));
    } else {
      window.dispatchEvent(new CustomEvent<OpenTaskDetail>(OPEN_TASK_EVENT, { detail: { taskId: item.open.target, workspaceId: item.open.workspace } }));
    }
    onOpened?.();
  };

  return (
    <div className="chat-row chat-brief-row">
      <article className="chat-brief" aria-label={`${automation}: the ${briefWeekday(brief.at)} brief`}>
        <span className="chat-brief-side chat-brief-side--l" aria-hidden>
          {sides.date}
        </span>
        <span className="chat-brief-side chat-brief-side--r" aria-hidden>
          {sides.time}
        </span>
        <div className="chat-brief-cover" style={coverStyle(brief.at)}>
          <h2 className="chat-brief-title">
            <i>The</i>
            <b>{briefWeekday(brief.at)}</b>
            <b>Brief</b>
          </h2>
        </div>
        <div className="chat-brief-cap">
          <p>{brief.lead}</p>
          <small>
            {automation}
            <br />
            {captionCount(brief)}
          </small>
        </div>
        {first && (
          <div className="chat-brief-first">
            <h3>Start here</h3>
            <div>
              <p className="chat-brief-first-label">
                {first.label} · {first.title}
              </p>
              <p className="chat-brief-first-why">{brief.start?.key === first.key && brief.start.why ? brief.start.why : first.detail}</p>
            </div>
            <button type="button" className="chat-brief-sticker" aria-label={`Open ${first.label}`} onClick={(e) => open(first, e)}>
              <svg viewBox="0 0 100 100" aria-hidden>
                <path d="M50 2l7 10 12-5 2 12 13 1-4 12 11 7-9 9 7 11-12 4 1 13-13-2-5 12-10-8-10 8-5-12-13 2 1-13-12-4 7-11-9-9 11-7-4-12 13-1 2-12 12 5z" />
              </svg>
              <span>
                Let&apos;s
                <br />
                go →
              </span>
            </button>
          </div>
        )}
        {rest.length > 0 && (
          <ul className="chat-brief-list">
            {shown.map((item, index) => {
              const ago = age(item.since_ms, brief.at);
              const detail = `${item.detail}${ago && item.section !== "review" ? `, ${ago}` : ""}`;
              return (
                <li key={item.key}>
                  {/* One line per item; the whole text is in the tooltip. */}
                  <button type="button" onClick={(e) => open(item, e)} title={`${item.label} · ${item.title} — ${detail}\n${SECTION_NAME[item.section]}`}>
                    <span className="chat-brief-n">{roman(index + 2)}</span>
                    <span className="chat-brief-what">
                      {item.label} · {item.title}
                      <em> — {detail}</em>
                    </span>
                    <span className="chat-brief-k" data-new={item.new || item.again || undefined}>
                      {item.new ? "new" : item.again ? "still waiting" : item.section === "in_review" ? "in review" : "seen"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {rest.length > ROWS_SHOWN && (
          <button type="button" className="chat-brief-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? "Show fewer" : `Show ${rest.length - ROWS_SHOWN} more`}
          </button>
        )}
        {(brief.more.length > 0 || brief.failed.length > 0) && (
          <p className="chat-brief-foot">
            {brief.more.map((m) => `${m.count} more ${SECTION_NAME[m.section].toLowerCase()}`).join(" · ")}
            {brief.more.length > 0 && brief.failed.length > 0 ? " · " : ""}
            {brief.failed.length > 0 ? `Not read: ${brief.failed.join("; ")}` : ""}
          </p>
        )}
      </article>
    </div>
  );
}
