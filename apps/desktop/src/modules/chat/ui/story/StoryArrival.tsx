"use client";
import "@/styles/lotusbot-story.css";
import { useRef, useState } from "react";
import { openLink } from "@/lib/link-router";
import { firstSignal } from "../../domain/story/shape";
import { SNOOZE_MS, sayTime } from "../../domain/story/remind";
import { sourceName, wordsFor } from "../../domain/story/words";
import { briefWaiting, useBrief } from "../../runtime/brief-store";
import { actOnStory, type LatestStory } from "../../runtime/story-client";
import { sawStory, useStorySlip } from "../../runtime/story-store";
import { useLotusBotFace } from "../LotusBotMark";
import { OPEN_THREAD_EVENT, type OpenThreadDetail } from "../timeline/MorningBrief";
import { useBesideBrowser } from "../use-beside-browser";

/** How long the slip shows that it understood, before it goes. */
const SAID_MS = 1800;

/** Reminds of all of it again in ten minutes, and says so. */
async function putOff({ story, runId }: LatestStory): Promise<string> {
  const now = Date.now();
  const words = wordsFor(story.lang);
  for (const part of story.parts) {
    if (part.signal) await actOnStory(runId, part.signal, { type: "remind", atMs: now + SNOOZE_MS });
  }
  return words.willRemindAgain(sayTime(now + SNOOZE_MS, words, now));
}

/**
 * A slip in the corner of any view when someone needs the user (ADR-0072). It says the lead and
 * steps aside: the story and its tools are in LotusBot's chat. A newer story replaces the older.
 * A reminder can also be put off from here, without leaving the work in hand.
 * Over a browser it stays a short while only (`useBesideBrowser`).
 * Mounted in AppShell beside the morning brief's deck, and stands above it when both wait.
 */
export function StoryArrival() {
  const latest = useStorySlip();
  const brief = useBrief();
  const { name, avatar } = useLotusBotFace(latest !== null);
  const slip = useRef<HTMLDivElement>(null);
  const aside = useBesideBrowser(slip, latest?.story.at ?? null);
  const [answer, setAnswer] = useState<{ at: number; text: string; done: boolean } | null>(null);
  if (!latest || aside) return null;
  const { story } = latest;
  const said = answer?.at === story.at ? answer : null;
  const words = wordsFor(story.lang);
  const signal = firstSignal(story);
  const away = () => sawStory(story.at);
  const snooze = async () => {
    try {
      setAnswer({ at: story.at, text: await putOff(latest), done: true });
      setTimeout(away, SAID_MS);
    } catch (reason) {
      setAnswer({ at: story.at, text: String(reason), done: false });
    }
  };
  return (
    <div ref={slip} className="story-slip" role="status" data-covers-browser="" lang={story.lang} data-above-brief={briefWaiting(brief) || undefined} key={story.at}>
      <div className="story-slip-head">
        <span aria-hidden>{avatar}</span>
        <b>{name}</b>
        <button type="button" className="story-slip-x" aria-label={words.putAway} onClick={away}>
          ×
        </button>
      </div>
      <p>{said?.text ?? story.lead}</p>
      <div className="story-slip-foot" hidden={said?.done}>
        <button
          type="button"
          className="story-btn story-btn--primary"
          onClick={() => {
            away();
            window.dispatchEvent(new CustomEvent<OpenThreadDetail>(OPEN_THREAD_EVENT, { detail: {} }));
          }}
        >
          {words.see}
        </button>
        {story.reminder && (
          <button type="button" className="story-btn story-btn--ghost" onClick={() => void snooze()}>
            {words.tenMinutes}
          </button>
        )}
        {signal && !story.reminder && (
          <button
            type="button"
            className="story-btn story-btn--ghost"
            onClick={(event) => {
              away();
              void openLink(signal.link, { click: event.nativeEvent });
            }}
          >
            {words.openIn(sourceName(signal.source))}
          </button>
        )}
      </div>
    </div>
  );
}
