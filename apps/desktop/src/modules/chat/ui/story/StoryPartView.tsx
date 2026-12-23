"use client";
import { useId, useMemo, useState } from "react";
import { splitAtPerson } from "../../domain/story/shape";
import type { ReplyChoice, StoryPart } from "../../domain/story/story";
import { StoryBlockView } from "./blocks/registry";
import { PartFoot } from "./PartFoot";
import { PersonDot } from "./PersonDot";
import { StoryPartContext, useStoryDesk } from "./story-context";

/** One thing LotusBot tells: its words, the person's name opening what they wrote, then the tools. */
export function StoryPartView({ part }: { part: StoryPart }) {
  const { words, reminder, signal: find, outcome } = useStoryDesk();
  const signal = part.signal ? find(part.signal) : null;
  const skipped = signal !== null && Boolean(outcome(signal.key).skip);
  const reply = part.blocks.find((b) => b.type === "reply");
  const first = reply && !reply.ask ? reply.choices[0] : null;
  const [choice, pick] = useState<ReplyChoice | null>(first);
  const [original, setOriginal] = useState(false);
  const quoteId = useId();
  const state = useMemo(() => ({ signal, choice, pick }), [signal, choice]);
  const named = signal ? splitAtPerson(part.text, signal.person) : null;

  return (
    <StoryPartContext.Provider value={state}>
      <section>
        <p>
          {signal ? (
            <>
              {named?.before}
              <button type="button" className="story-person" aria-expanded={original} aria-controls={quoteId} title={words.original(signal.person)} onClick={() => setOriginal((on) => !on)}>
                <PersonDot name={signal.person} />
                {named?.name ?? signal.person}
              </button>
              {named ? named.after : ` · ${part.text}`}
            </>
          ) : (
            part.text
          )}
        </p>
        {signal && original && (
          <blockquote className="story-quote" id={quoteId}>
            <small>{signal.place}</small>
            {signal.quote}
          </blockquote>
        )}
        {skipped ? (
          <p className="story-soft" role="status">
            {reminder ? words.doneReminding : words.skipped}
          </p>
        ) : (
          <>
            {part.blocks.map((block, index) => (
              <StoryBlockView key={`${block.type}:${index}`} block={block} />
            ))}
            {signal && <PartFoot signal={signal} blocks={part.blocks} />}
          </>
        )}
      </section>
    </StoryPartContext.Provider>
  );
}
