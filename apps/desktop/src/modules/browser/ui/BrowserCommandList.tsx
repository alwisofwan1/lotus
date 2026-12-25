"use client";

import { ArrowUpRight, Globe, House, Maximize2, Search, Smartphone } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import { viewportItemLabel, type CommandItem } from "../domain/command-bar";

// What a focused address offers (mockups/lotus-browser-chrome.html, Lotus Task #373). It drops
// over the page, which steps aside for a still while it is open: that is fine here, since the
// person is typing, not watching the page.

export const COMMAND_LIST_ID = "chat-stage-commands";

export function commandOptionId(item: CommandItem): string {
  return `${COMMAND_LIST_ID}-${item.id}`;
}

function describe(item: CommandItem, shown: (url: string) => string): { icon: ReactNode; text: ReactNode; hint?: string } {
  switch (item.kind) {
    case "go":
      return { icon: <ArrowUpRight size={14} />, text: <>Go to <span className="chat-stage-cmd-mono">{shown(item.url)}</span></> };
    case "search":
      return { icon: <Globe size={14} />, text: <>Search the web for “{item.query}”</> };
    case "find":
      return { icon: <Search size={14} />, text: <>Find “{item.query}” on this page</>, hint: "⌘F" };
    case "home":
      return { icon: <House size={14} />, text: <>Home · <span className="chat-stage-cmd-mono">{shown(item.url)}</span></> };
    case "viewport":
      return { icon: item.mode === "auto" ? <Maximize2 size={14} /> : <Smartphone size={14} />, text: viewportItemLabel(item.mode) };
  }
}

interface BrowserCommandListProps {
  items: CommandItem[];
  selected: number;
  onRun: (item: CommandItem) => void;
  onHover: (index: number) => void;
  /** How an address is written in the list. */
  shown: (url: string) => string;
  keyLabel: (keys: string) => string;
  /** The address it hangs under. On <body>, so no header clips it. */
  anchor: RefObject<HTMLElement | null>;
}

export function BrowserCommandList({ items, selected, onRun, onHover, shown, keyLabel, anchor }: BrowserCommandListProps) {
  const list = useRef<HTMLDivElement>(null);
  // Placed before paint, straight on the element: under the address, at least 320 px wide.
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    const el = list.current;
    if (!r || !el) return;
    const width = Math.max(320, r.width);
    el.style.top = `${r.bottom + 6}px`;
    el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
    el.style.width = `${width}px`;
  });
  const firstPage = items.findIndex((item) => item.kind === "home" || item.kind === "viewport");
  return createPortal(
    <div ref={list} className="chat-stage-cmd" id={COMMAND_LIST_ID} role="listbox" aria-label="Suggestions">
      {items.map((item, index) => {
        const { icon, text, hint } = describe(item, shown);
        return (
          <div key={item.id} role="presentation">
            {index === firstPage && (
              <div className="chat-stage-cmd-head" role="presentation">
                {index > 0 && <div className="chat-stage-cmd-sep" />}
                This page
              </div>
            )}
            <div
              id={commandOptionId(item)}
              role="option"
              aria-selected={index === selected}
              className="chat-stage-cmd-item"
              // Keeps the address focused, so its blur does not close the list before the click.
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => index !== selected && onHover(index)}
              onClick={() => onRun(item)}
            >
              <span className="chat-stage-cmd-icon" aria-hidden>
                {icon}
              </span>
              <span className="chat-stage-cmd-text">{text}</span>
              {index === selected ? <span className="chat-stage-cmd-hint">↩</span> : hint && <span className="chat-stage-cmd-hint">{keyLabel(hint)}</span>}
            </div>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
