"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { StorySignal } from "../../domain/story/story";
import { sourceName } from "../../domain/story/words";
import { useStoryDesk } from "./story-context";

/**
 * A draft the user reads, changes and sends. Nothing goes out without the button (or ⌘↵).
 * `draft` replaces the text only when it changes, so the user's own edits stay until they pick
 * another answer.
 */
export function SendBox({ signal, draft, remindAt, declines = false, tone, onTone, link = false }: {
  signal: StorySignal;
  draft: string;
  /** The later time the draft promises: LotusBot reminds the user then. */
  remindAt?: number | null;
  /** The draft says no, so the date of the message is not kept. */
  declines?: boolean;
  tone?: "casual" | "formal";
  onTone?: (tone: "casual" | "formal") => void;
  link?: boolean;
}) {
  const { words, act, open } = useStoryDesk();
  const [text, setText] = useState(draft);
  const [from, setFrom] = useState(draft);
  if (from !== draft) {
    setFrom(draft);
    setText(draft);
  }
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const send = async () => {
    if (sending || !text.trim()) return;
    setSending(true);
    setError(null);
    try {
      await act(signal.key, { type: "reply", text: text.trim(), ...(remindAt ? { remindAt } : {}), ...(declines ? { declines } : {}) });
    } catch (reason) {
      setError(String(reason));
      setSending(false);
    }
  };

  return (
    <div className="story-write">
      <textarea
        ref={area}
        aria-label={words.replyTo(signal.person)}
        value={text}
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {error && (
        <p className="story-error" role="alert">
          {error}
        </p>
      )}
      <div className="story-write-foot">
        {tone && onTone && (
          <>
            {(["casual", "formal"] as const).map((t) => (
              <button key={t} type="button" className="story-tone" aria-pressed={tone === t} onClick={() => onTone(t)}>
                {words[t]}
              </button>
            ))}
          </>
        )}
        <span className="story-space" />
        {link && (
          <button type="button" className="story-link" onClick={(event) => open(signal.link, event)}>
            {words.openIn(sourceName(signal.source))}
          </button>
        )}
        <button type="button" className="story-btn story-btn--primary" disabled={sending || !text.trim()} onClick={() => void send()}>
          {sending ? words.sending : words.send(signal.person)}
        </button>
      </div>
    </div>
  );
}
