"use client";
import { useState } from "react";
import type { BlockOf } from "../../../domain/story/story";
import { SendBox } from "../SendBox";
import { SentNote } from "../SentNote";
import { useStoryDesk, useStoryPart } from "../story-context";

/** Ready answers, each a draft in two tones. A block with its own question waits for a pick. */
export function ReplyBlock({ block }: { block: BlockOf<"reply"> }) {
  const { words, outcome } = useStoryDesk();
  const { signal, choice, pick } = useStoryPart();
  const [tone, setTone] = useState<"casual" | "formal">("casual");
  if (!signal) return null;
  const sent = outcome(signal.key).reply;
  if (sent) return <SentNote person={signal.person} text={sent.text} />;
  const picked = choice ?? (block.ask ? null : block.choices[0]);
  return (
    <>
      <p>{block.ask ?? words.ask}</p>
      <div className="story-picks">
        {block.choices.map((c) => (
          <button key={c.label} type="button" className="story-pill" aria-pressed={c === picked} onClick={() => pick(c)}>
            {c.label}
          </button>
        ))}
      </div>
      {picked && (
        <SendBox
          signal={signal}
          draft={picked[tone]}
          remindAt={picked.atMs}
          declines={picked.declines}
          // One draft for both tones leaves nothing to choose.
          {...(picked.casual === picked.formal ? {} : { tone, onTone: setTone })}
          link
        />
      )}
    </>
  );
}
