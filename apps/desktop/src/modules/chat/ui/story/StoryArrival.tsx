"use client";
import "@/styles/lotusbot-story.css";
import { useRef } from "react";
import { openLink } from "@/lib/link-router";
import { firstSignal } from "../../domain/story/shape";
import { sourceName, wordsFor } from "../../domain/story/words";
import { briefWaiting, useBrief } from "../../runtime/brief-store";
import { sawStory, useStorySlip } from "../../runtime/story-store";
import { useLotusBotFace } from "../LotusBotMark";
import { OPEN_THREAD_EVENT, type OpenThreadDetail } from "../timeline/MorningBrief";
import { useBesideBrowser } from "../use-beside-browser";

/**
 * A slip in the corner of any view when someone needs the user (ADR-0072). It says the lead and
 * steps aside: the story and its tools are in LotusBot's chat. A newer story replaces the older.
 * Over a browser it stays a short while only (`useBesideBrowser`).
 * Mounted in AppShell beside the morning brief's deck, and stands above it when both wait.
 */
export function StoryArrival() {
  const latest = useStorySlip();
  const brief = useBrief();
  const { name, avatar } = useLotusBotFace(latest !== null);
  const slip = useRef<HTMLDivElement>(null);
  const aside = useBesideBrowser(slip, latest?.story.at ?? null);
  if (!latest || aside) return null;
  const { story } = latest;
  const words = wordsFor(story.lang);
  const signal = firstSignal(story);
  const away = () => sawStory(story.at);
  return (
    <div ref={slip} className="story-slip" role="status" data-covers-browser="" lang={story.lang} data-above-brief={briefWaiting(brief) || undefined} key={story.at}>
      <div className="story-slip-head">
        <span aria-hidden>{avatar}</span>
        <b>{name}</b>
        <button type="button" className="story-slip-x" aria-label={words.putAway} onClick={away}>
          ×
        </button>
      </div>
      <p>{story.lead}</p>
      <div className="story-slip-foot">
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
        {signal && (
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
