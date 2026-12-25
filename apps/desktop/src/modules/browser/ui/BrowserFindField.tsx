"use client";

import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { clearEmbeddedBrowserPreviewFind, findInEmbeddedBrowserPreview, type BrowserFindResult } from "@/lib/tauri/browser-preview";

// ⌘F in a Lotus Browser (mockups/lotus-browser-chrome.html, Lotus Task #373): the address turns
// into this field. It sits in the bar, never over the page, so the marks it puts on the page stay
// live while you type.

/** Typing waits this long before it searches the page. */
const TYPE_DELAY_MS = 120;

export function findCountLabel(query: string, result: BrowserFindResult | null): string {
  if (!query.trim() || !result) return "";
  if (result.count === 0) return "No matches";
  return `${result.index + 1} of ${result.count}${result.capped ? "+" : ""}`;
}

interface BrowserFindFieldProps {
  slot: string;
  /** Where the page is: a new page is searched again. */
  pageKey: string | null;
  /** Grows each time ⌘F is pressed again: the text is selected for a new search. */
  focusTurn: number;
  /** What the field starts with, searched at once. */
  initialQuery?: string;
  onClose: () => void;
}

export function BrowserFindField({ slot, pageKey, focusTurn, initialQuery = "", onClose }: BrowserFindFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<BrowserFindResult | null>(null);
  /** Only the newest request may set the count. */
  const turn = useRef(0);

  const search = (text: string, step: 0 | 1 | -1) => {
    const mine = ++turn.current;
    findInEmbeddedBrowserPreview(text, step, slot).then(
      (found) => mine === turn.current && setResult(found),
      () => mine === turn.current && setResult(null),
    );
  };

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [focusTurn]);

  // Typing, or a new page under the same words: search from the top of what is in view.
  useEffect(() => {
    if (!query.trim()) {
      turn.current += 1;
      void clearEmbeddedBrowserPreviewFind(slot).catch(() => {});
      return;
    }
    const timer = setTimeout(() => search(query, 0), TYPE_DELAY_MS);
    return () => clearTimeout(timer);
    // `search` is rebuilt each render; it reads only `slot`, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, pageKey, slot]);

  // Closing takes the marks off the page.
  useEffect(() => () => void clearEmbeddedBrowserPreviewFind(slot).catch(() => {}), [slot]);

  const move = (step: 1 | -1) => {
    if (query.trim()) search(query, step);
  };
  const shown = query.trim() ? result : null;
  const none = shown?.count === 0;

  return (
    <div className="chat-stage-addr chat-stage-find" data-editing role="search">
      <Search className="chat-stage-find-icon" size={13} aria-hidden />
      <input
        ref={input}
        className="chat-stage-url"
        aria-label="Find on page"
        placeholder="Find on page"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          if (!event.target.value.trim()) setResult(null);
        }}
        onKeyDown={(event) => {
          const mod = event.metaKey || event.ctrlKey;
          if (event.key === "Enter" || (mod && event.key.toLowerCase() === "g")) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <span className="chat-stage-find-count" data-none={none || undefined} aria-live="polite">
        {findCountLabel(query, shown)}
      </span>
      <button type="button" className="chat-stage-nav" aria-label="Previous match" title="Previous match · ⇧↩" disabled={!shown?.count} onClick={() => move(-1)}>
        <ChevronUp size={14} aria-hidden />
      </button>
      <button type="button" className="chat-stage-nav" aria-label="Next match" title="Next match · ↩" disabled={!shown?.count} onClick={() => move(1)}>
        <ChevronDown size={14} aria-hidden />
      </button>
      <button type="button" className="chat-stage-nav" aria-label="Close find" title="Close · Esc" onClick={onClose}>
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
