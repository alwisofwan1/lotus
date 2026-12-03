"use client";

// The page asks (#374): a page's alert, confirm or prompt floats as a card over the page, the way
// a browser shows one. The native page cannot be drawn over, so while the card is open the
// Preview counts as covered: it shows a still of the page, dimmed, and the card on top. The page
// waits until the human answers; ↩ is OK, Esc is Cancel, and Tab stays inside the card.

import { Globe, Mic, Video } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import type { BrowserDialog } from "@/lib/tauri/browser-preview";

interface Props {
  dialog: BrowserDialog;
  /** A prompt's text, held by the caller. */
  value: string;
  onValue: (value: string) => void;
  onAnswer: (ok: boolean) => void;
}

/** ↩ answers OK and Esc Cancel; Tab and ⇧Tab go round the card's own controls. */
export function dialogKeys(onAnswer: (ok: boolean) => void) {
  return (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      // A focused Cancel answers Cancel; everything else in the card is OK.
      const cancel = (event.target as HTMLElement).closest?.("[data-cancel]");
      event.preventDefault();
      event.stopPropagation();
      onAnswer(!cancel);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onAnswer(false);
    } else if (event.key === "Tab") {
      const stops = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("input, button"));
      if (stops.length === 0) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : at === stops.length - 1 ? 0 : at + 1;
      event.preventDefault();
      stops[next].focus();
    }
  };
}

export function BrowserDialogCard({ dialog, value, onValue, onAnswer }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const alert = dialog.kind === "alert";
  const media = dialog.kind === "media";
  const verb = alert ? "says" : "asks";

  // The keyboard comes to the question, so ↩ and Esc work at once.
  useEffect(() => {
    if (dialog.kind === "prompt") {
      field.current?.focus();
      field.current?.select();
    } else if (dialog.kind === "media") {
      // A stray ↩ must not turn the camera on: the keyboard starts on Don't allow.
      no.current?.focus();
    } else {
      ok.current?.focus();
    }
  }, [dialog.id, dialog.kind]);

  return (
    <div className="chat-page-ask-scrim">
      <div
        className="chat-page-ask"
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-label={`${dialog.origin || "The page"} ${verb}`}
        aria-describedby={`chat-page-ask-${dialog.id}`}
        onKeyDown={dialogKeys(onAnswer)}
      >
        <div className="chat-page-ask-head">
          <span className="chat-page-ask-site" title={dialog.agent ? `${dialog.agent}'s step made the page ${verb === "says" ? "say this" : "ask"}` : undefined}>
            {dialog.agent ? (
              <span className="chat-page-ask-agent" aria-hidden>
                {dialog.agent.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <Globe size={12} aria-hidden />
            )}
            <span className="chat-page-ask-origin">{dialog.origin || "This page"}</span>
          </span>
          <span className="chat-page-ask-verb">{verb}</span>
        </div>
        <div id={`chat-page-ask-${dialog.id}`} className="chat-page-ask-text" data-media={media || undefined}>
          {media && (/camera/.test(dialog.message) ? <Video size={15} aria-hidden /> : <Mic size={15} aria-hidden />)}
          {dialog.message}
        </div>
        {dialog.kind === "prompt" && (
          <input ref={field} className="chat-page-ask-input" aria-label="Answer" value={value} spellCheck={false} onChange={(e) => onValue(e.target.value)} />
        )}
        <div className="chat-page-ask-foot">
          <span className="chat-page-ask-hint">
            {media ? "For this site until Lotus quits" : dialog.agent ? `${dialog.agent} waits for you` : alert ? "↩ OK" : "↩ OK · esc Cancel"}
          </span>
          {!alert && (
            <button ref={no} type="button" className="chat-page-ask-btn" data-cancel onClick={() => onAnswer(false)}>
              {media ? "Don't allow" : "Cancel"}
            </button>
          )}
          <button ref={ok} type="button" className="chat-page-ask-btn" data-primary onClick={() => onAnswer(true)}>
            {media ? "Allow" : "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
