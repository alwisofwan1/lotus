"use client";

// The page asks (#374, mockups/lotus-browser-chrome.html): a page's alert, confirm or prompt takes
// the bar's place, the way ⋯ does, because nothing may cover the page. The page waits under it
// until the human answers; ↩ is OK, Esc is Cancel. A long question keeps "asks:" and the buttons
// in the bar, and its full text opens in a block under the bar (BrowserDialogMore).

import { Info, MessageSquare } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import type { BrowserDialog } from "@/lib/tauri/browser-preview";

/** Text that does not fit one line of the bar opens in the block under it. */
export function dialogIsLong(dialog: Pick<BrowserDialog, "message">): boolean {
  return dialog.message.includes("\n") || dialog.message.length > 90;
}

interface Props {
  dialog: BrowserDialog;
  /** A prompt's text, held by the caller so the block under the bar edits the same value. */
  value: string;
  onValue: (value: string) => void;
  onAnswer: (ok: boolean) => void;
}

/** ↩ answers OK and Esc Cancel, from anywhere in the strip or its block. */
export function dialogKeys(onAnswer: (ok: boolean) => void) {
  return (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      onAnswer(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onAnswer(false);
    }
  };
}

export function BrowserDialogStrip({ dialog, value, onValue, onAnswer }: Props) {
  const long = dialogIsLong(dialog);
  const input = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const alert = dialog.kind === "alert";

  // The keyboard comes to the question, so ↩ and Esc work at once.
  useEffect(() => {
    if (dialog.kind === "prompt" && !long) {
      input.current?.focus();
      input.current?.select();
    } else if (!(dialog.kind === "prompt" && long)) {
      ok.current?.focus();
    }
  }, [dialog.id, dialog.kind, long]);

  return (
    <div className="chat-stage-ask" role={alert ? "alertdialog" : "dialog"} aria-label={`${dialog.origin || "The page"} asks`} onKeyDown={dialogKeys(onAnswer)}>
      {dialog.agent ? (
        <span className="chat-stage-ask-agent" title={`${dialog.agent}'s step made the page ask`} aria-hidden>
          {dialog.agent.slice(0, 1).toUpperCase()}
        </span>
      ) : alert ? (
        <Info className="chat-stage-ask-icon" size={14} aria-hidden />
      ) : (
        <MessageSquare className="chat-stage-ask-icon" size={14} aria-hidden />
      )}
      {dialog.origin && <span className="chat-stage-ask-who">{dialog.origin}</span>}
      {long ? (
        <span className="chat-stage-ask-q" data-muted>
          {alert ? "says:" : "asks:"}
        </span>
      ) : (
        <span className="chat-stage-ask-q" title={dialog.message}>
          {alert ? dialog.message : `asks: ${dialog.message}`}
        </span>
      )}
      {dialog.kind === "prompt" && !long ? (
        <input ref={input} className="chat-stage-ask-input" aria-label={dialog.message || "Answer"} value={value} onChange={(e) => onValue(e.target.value)} />
      ) : (
        <span className="chat-stage-ask-grow" />
      )}
      <span className="chat-stage-ask-hint">{dialog.agent ? `${dialog.agent} waits for you` : alert ? "↩ OK" : "↩ OK · Esc Cancel"}</span>
      {!alert && (
        <button type="button" className="chat-stage-ask-btn" onClick={() => onAnswer(false)}>
          Cancel
        </button>
      )}
      <button ref={ok} type="button" className="chat-stage-ask-btn" data-primary onClick={() => onAnswer(true)}>
        OK
      </button>
    </div>
  );
}

/** A long question's full text, under the bar; the page moves down while it is open. */
export function BrowserDialogMore({ dialog, value, onValue, onAnswer }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (dialog.kind === "prompt") {
      input.current?.focus();
      input.current?.select();
    }
  }, [dialog.id, dialog.kind]);
  return (
    <div className="chat-stage-ask-more" role="document" onKeyDown={dialogKeys(onAnswer)}>
      {dialog.message}
      {dialog.kind === "prompt" && (
        <input ref={input} className="chat-stage-ask-input" aria-label="Answer" value={value} onChange={(e) => onValue(e.target.value)} />
      )}
    </div>
  );
}
