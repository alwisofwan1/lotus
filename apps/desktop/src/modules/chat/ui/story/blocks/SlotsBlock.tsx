"use client";
import { useState } from "react";
import type { BlockOf } from "../../../domain/story/story";
import { SendBox } from "../SendBox";
import { SentNote } from "../SentNote";
import { useStoryDesk, useStoryPart } from "../story-context";

/** The times someone offered: pick one, then read and send the answer. */
export function SlotsBlock({ block }: { block: BlockOf<"slots"> }) {
  const { outcome } = useStoryDesk();
  const { signal } = useStoryPart();
  const [picked, setPicked] = useState<number | null>(null);
  if (!signal) return null;
  const sent = outcome(signal.key).reply;
  if (sent) return <SentNote person={signal.person} text={sent.text} />;
  return (
    <>
      <div className="story-slots">
        {block.options.map((slot, index) => (
          <button key={slot.title} type="button" className="story-slot" aria-pressed={picked === index} onClick={() => setPicked(index)}>
            <b>{slot.title}</b>
            {slot.note && <small>{slot.note}</small>}
          </button>
        ))}
      </div>
      {picked !== null && <SendBox signal={signal} draft={block.options[picked].draft} link />}
    </>
  );
}
