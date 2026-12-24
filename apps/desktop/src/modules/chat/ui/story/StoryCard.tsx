"use client";
import "@/styles/lotusbot-story.css";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { openLink } from "@/lib/link-router";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { clock, sourcesOf } from "../../domain/story/shape";
import type { Story, StoryAct, StoryOutcomes } from "../../domain/story/story";
import { sourceName, wordsFor } from "../../domain/story/words";
import { actOnStory, getStoryOutcomes } from "../../runtime/story-client";
import { sawStory } from "../../runtime/story-store";
import { FileLinksContext } from "../ChatFiles";
import { useLotusBotFace } from "../LotusBotMark";
import { StoryDeskContext, type StoryDesk } from "./story-context";
import { StoryPartView } from "./StoryPartView";

const NOTHING = {};

/**
 * What LotusBot tells about messages that came in (ADR-0072, mockups/lotusbot-slack-watch.html):
 * its own words first, and a small tool only where one helps. No card around it: LotusBot is
 * talking, not filing a report.
 */
export function StoryCard({ story, runId }: { story: Story; runId: string }) {
  const words = wordsFor(story.lang);
  const { name, avatar } = useLotusBotFace(true);
  const links = useContext(FileLinksContext);
  const [outcomes, setOutcomes] = useState<StoryOutcomes | null>(null);
  const [openedAt] = useState(() => Date.now());
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      void getStoryOutcomes(runId).then(
        (done) => live && setOutcomes(done),
        // Unknown is not "nothing done", but Rust refuses a second send anyway.
        () => live && setOutcomes((known) => known ?? {}),
      );
    load();
    // A reminder settles by itself, and the corner slip can move one.
    const stop = subscribeToAutomationChanges(load);
    return () => {
      live = false;
      stop();
    };
  }, [runId]);

  // Seen here, so the slip in the corner has nothing left to say.
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && sawStory(story.at));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [story.at]);

  const act = useCallback(async (signal: string, what: StoryAct) => setOutcomes(await actOnStory(runId, signal, what)), [runId]);
  const browse = links?.browse;
  const desk = useMemo<StoryDesk>(
    () => ({
      words,
      at: story.at,
      reminder: story.reminder,
      signal: (key) => story.signals.find((s) => s.key === key) ?? null,
      outcome: (key) => outcomes?.[key] ?? NOTHING,
      act,
      open: (link: string, event?: MouseEvent) => void openLink(link, { click: event?.nativeEvent ?? null, here: browse }),
    }),
    [words, story, outcomes, act, browse],
  );
  const sources = sourcesOf(story).map(sourceName).join(", ");
  const from = (near: number) => {
    const time = clock(story.at, words.locale, near);
    return story.reminder ? words.fromReminder(time) : words.from(sources, time);
  };

  return (
    <div className="chat-row story-row">
      <article className="story" ref={root} lang={story.lang} aria-label={`${name}, ${from(story.at)}`}>
        <span className="story-avatar" aria-hidden>
          {avatar}
        </span>
        <div className="story-body">
          <p className="story-from">
            {name} · {from(openedAt)}
          </p>
          {/* Until it is known what was done, the tools would offer a second send. */}
          <StoryDeskContext.Provider value={desk}>
            <div inert={outcomes === null}>
              {story.parts.map((part, index) => (
                <StoryPartView key={part.signal ?? `part:${index}`} part={part} />
              ))}
            </div>
          </StoryDeskContext.Provider>
          {story.more > 0 && <p className="story-soft">{words.more(story.more, sources)}</p>}
        </div>
      </article>
    </div>
  );
}
