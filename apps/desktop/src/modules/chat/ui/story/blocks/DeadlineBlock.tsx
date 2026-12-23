"use client";
import { useEffect, useState } from "react";
import { clock, railState } from "../../../domain/story/shape";
import type { BlockOf } from "../../../domain/story/story";
import { useStoryDesk, useStoryPart } from "../story-context";

/** How much time is left, and where the picked answer lands in it. */
export function DeadlineBlock({ block }: { block: BlockOf<"deadline"> }) {
  const { words, outcome } = useStoryDesk();
  const { signal, choice } = useStoryPart();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, []);
  if (!signal || outcome(signal.key).reply) return null;
  const { percent, tone } = railState(block.fromMs, block.dueMs, choice, now);
  const mark = tone === "passed" ? words.passed : choice?.mark || words.now;
  return (
    <div className="story-time" data-tone={tone}>
      <div className="story-rail" aria-hidden>
        <span className="story-rail-fill" style={{ width: tone === "declined" ? 0 : `${percent}%` }} />
        <span className="story-rail-mark" style={{ left: `${percent}%` }}>
          {mark}
        </span>
      </div>
      <div className="story-rail-ends">
        <span>{clock(block.fromMs, words.locale, now)}</span>
        <span>{words.due(clock(block.dueMs, words.locale, now), signal.person)}</span>
      </div>
    </div>
  );
}
