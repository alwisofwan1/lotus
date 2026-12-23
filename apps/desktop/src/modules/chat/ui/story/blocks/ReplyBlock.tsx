"use client";
import { useState } from "react";
import type { BlockOf } from "../../../domain/story/story";
import { SendBox } from "../SendBox";
import { SentNote } from "../SentNote";
import { useStoryDesk, useStoryPart } from "../story-context";

/** Ready answers, each a draft in two tones. */
export function ReplyBlock({ block }: { block: BlockOf<"reply"> }) {
  const { words, outcome } = useStoryDesk();
  const { signal, choice, pick } = useStoryPart();
  const [tone, setTone] = useState<"casual" | "formal">("casual");
  if (!signal) return null;
  const sent = outcome(signal.key).reply;
  if (sent) return <SentNote person={signal.person} text={sent.text} />;
  const picked = choice ?? block.choices[0];
  return (
    <>
      <p>{words.ask}</p>
      <div className="story-picks">
        {block.choices.map((c) => (
          <button key={c.label} type="button" className="story-pill" aria-pressed={c === picked} onClick={() => pick(c)}>
            {c.label}
          </button>
        ))}
      </div>
      <SendBox signal={signal} draft={picked[tone]} tone={tone} onTone={setTone} link />
    </>
  );
}
