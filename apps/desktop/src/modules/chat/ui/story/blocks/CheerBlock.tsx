"use client";
import { useState } from "react";
import { splitAtPerson } from "../../../domain/story/shape";
import type { BlockOf } from "../../../domain/story/story";
import { EMOJI } from "../../../domain/story/words";
import { PersonDot } from "../PersonDot";
import { useStoryDesk } from "../story-context";

type Row = BlockOf<"cheer">["rows"][number];

/** News that needs no answer: one line each, and one emoji to say thanks. */
export function CheerBlock({ block }: { block: BlockOf<"cheer"> }) {
  return (
    <ul className="story-cheer">
      {block.rows.map((row) => (
        <CheerRow key={row.signal} row={row} />
      ))}
    </ul>
  );
}

function CheerRow({ row }: { row: Row }) {
  const { words, signal: find, outcome, act, open } = useStoryDesk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signal = find(row.signal);
  if (!signal) return null;
  const sent = outcome(signal.key).react;
  const named = splitAtPerson(row.text, signal.person);
  const send = async (emoji: NonNullable<Row["emoji"]>) => {
    setBusy(true);
    setError(null);
    try {
      await act(signal.key, { type: "react", emoji });
    } catch (reason) {
      setError(String(reason));
    }
    setBusy(false);
  };
  return (
    <li>
      <PersonDot name={signal.person} />
      <button type="button" className="story-cheer-text" title={signal.quote} onClick={(event) => open(signal.link, event)}>
        {named ? (
          <>
            {named.before}
            <b>{named.name}</b>
            {named.after}
          </>
        ) : (
          row.text
        )}
      </button>
      {sent ? (
        <span className="story-emoji" data-sent role="status">
          {EMOJI[sent.emoji]} {words.reacted}
        </span>
      ) : (
        row.emoji && (
          <button type="button" className="story-emoji" aria-label={`${words.react(signal.person)} ${EMOJI[row.emoji]}`} disabled={busy} onClick={() => void send(row.emoji!)}>
            {EMOJI[row.emoji]}
          </button>
        )
      )}
      {error && (
        <p className="story-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
