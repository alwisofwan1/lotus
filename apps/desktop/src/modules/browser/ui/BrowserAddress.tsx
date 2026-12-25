"use client";

// The address in the bar: a field with a smooth border that holds the page's name, the full address
// on focus, and progress (mockups/chat-preview-address.html, C). Focused, it is a command bar.

import { CircleAlert, Download, House, Lock, X } from "lucide-react";
import { useRef, useState } from "react";

import { zoomLabel, type ViewportFrame } from "@/lib/browser-viewport";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import { showBrowserDownload } from "@/lib/tauri/browser-preview";
import { commandItems, type CommandItem } from "../domain/command-bar";
import { addressHint, addressOf, awayFromHome, shownAddress } from "../domain/preview";
import { patchPage, placeOf, type Page } from "../store/pages";
import { AgentStepsChip } from "./AgentSteps";
import { AllSizesChip } from "./AllSizes";
import type { BrowserAgentDoing } from "./BrowserAgentControl";
import { BrowserCommandList, commandOptionId, COMMAND_LIST_ID } from "./BrowserCommandList";
import { MODE_ICON } from "./BrowserViewStrip";
import type { PageActions } from "./use-page-actions";

/** What is typed in the address and what it offers. Kept by the bar, whose form runs it. */
export function useCommandBar(url: string | null, page: Page, actions: PageActions, slot: string, onFind: (words: string) => void) {
  const [typed, setTyped] = useState(url ?? "");
  const [seenUrl, setSeenUrl] = useState(url);
  if (url !== seenUrl) {
    setSeenUrl(url);
    setTyped(url ?? "");
  }
  const [editing, setEditing] = useState(false);
  /** The highlighted item. */
  const [picked, setPicked] = useState(0);
  const at = placeOf(page);
  const items = editing ? commandItems(typed, { here: at ?? url ?? null, home: page.home, away: Boolean(page.home && awayFromHome(at, page.home)), mode: page.view.mode }, addressOf) : [];
  const index = Math.min(picked, items.length - 1);
  const current = items[index] ?? null;
  const run = (item: CommandItem) => {
    if (item.kind === "find") return onFind(item.query);
    (document.activeElement as HTMLElement | null)?.blur();
    if (item.kind === "viewport") patchPage(slot, { view: { ...page.view, mode: item.mode, rotated: false } });
    else actions.go(item.url);
  };
  const submit = () => (current ? run(current) : actions.go(typed));
  return { typed, setTyped, editing, setEditing, setPicked, items, index, current, run, submit };
}

interface BrowserAddressProps {
  slot: string;
  url: string | null;
  root?: string;
  page: Page;
  device: ViewportFrame | null;
  actions: PageActions;
  commands: ReturnType<typeof useCommandBar>;
  doing: BrowserAgentDoing | null;
  /** All sizes takes the page's place: its own chip says so. */
  allSizes: boolean;
}

export function BrowserAddress({ slot, url, root, page, device, actions, commands, doing, allSizes }: BrowserAddressProps) {
  const keyLabel = useFormatShortcut();
  const box = useRef<HTMLDivElement>(null);
  const { typed, setTyped, editing, setEditing, setPicked, items, index, current, run } = commands;
  const { here, title, download, home, view, loading, stalled } = page;
  const at = placeOf(page);
  const named = !editing && title && url;
  const setView = (more: Partial<Page["view"]>) => patchPage(slot, { view: { ...view, ...more } });
  const ModeIcon = MODE_ICON[view.mode];
  return (
    <div ref={box} className="chat-stage-addr" data-editing={editing || !url || undefined}>
      {!editing && <AgentStepsChip slot={slot} doing={doing} />}
      {!editing && /^https:/i.test(here ?? url ?? "") && <Lock className="chat-stage-lock" size={11} aria-hidden />}
      {named && (
        // The page's name, with its address small beside it (#373). The input stays on top,
        // transparent, so a click or Tab still lands in the address.
        <span className="chat-stage-where" aria-hidden>
          <span className="chat-stage-where-title">{title}</span>
          <span className="chat-stage-where-host">{addressHint(at ?? url, root)}</span>
        </span>
      )}
      <input
        className="chat-stage-url"
        data-under={named || undefined}
        aria-label="Address"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={items.length > 0}
        aria-controls={items.length ? COMMAND_LIST_ID : undefined}
        aria-activedescendant={current ? commandOptionId(current) : undefined}
        spellCheck={false}
        placeholder="localhost:3000"
        title={at ?? url ?? undefined}
        value={editing ? typed : shownAddress(at ?? typed, root)}
        onFocus={(event) => {
          if (at) setTyped(at);
          setEditing(true);
          setPicked(0);
          // The full address, selected, as a browser's bar does.
          const input = event.currentTarget;
          requestAnimationFrame(() => input.select());
        }}
        onBlur={() => setEditing(false)}
        onChange={(event) => {
          setTyped(event.target.value);
          setPicked(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!items.length) return;
            event.preventDefault();
            setPicked((index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setTyped(at ?? url ?? "");
            event.currentTarget.blur();
          }
        }}
      />
      {items.length > 0 && (
        <BrowserCommandList items={items} selected={index} onRun={run} onHover={setPicked} shown={(address) => addressHint(address, root)} keyLabel={keyLabel} anchor={box} />
      )}
      {/* Chips say only what is not normal; each click undoes it (mockups/lotus-browser-chrome.html, #373). */}
      {!editing && <AllSizesChip slot={slot} onAuto={() => setView({ mode: "auto", rotated: false })} />}
      {!editing && url && view.mode !== "auto" && !allSizes && (
        <button type="button" className="chat-stage-chip" title="Back to Auto" onClick={() => setView({ mode: "auto", rotated: false })}>
          <ModeIcon size={12} aria-hidden />
          {device?.label ?? view.mode}
          <X className="chat-stage-chip-x" size={10} aria-hidden />
        </button>
      )}
      {!editing && url && view.mode === "auto" && view.zoom !== 1 && (
        <button type="button" className="chat-stage-chip" title={`Back to 100% · ${keyLabel("⌘0")}`} onClick={() => setView({ zoom: 1 })}>
          {zoomLabel(view.zoom)}
          <X className="chat-stage-chip-x" size={10} aria-hidden />
        </button>
      )}
      {!editing && download && (
        download.phase === "finished" ? (
          <button type="button" className="chat-stage-chip chat-stage-download" title={`${download.name} is in Downloads · Show in Finder`} onClick={() => actions.tried("show the download", () => showBrowserDownload(download.id))}>
            <Download size={12} aria-hidden />
            <span className="chat-stage-download-name">{download.name}</span> · <b>Show</b>
          </button>
        ) : download.phase === "started" ? (
          <span className="chat-stage-chip chat-stage-download" role="status" title="Saving to Downloads">
            <Download size={12} aria-hidden />
            <span className="chat-stage-download-name">{download.name}</span>
            <span className="chat-stage-download-bar" aria-hidden />
          </span>
        ) : (
          <button type="button" className="chat-stage-chip chat-stage-failed" title="The download stopped" onClick={() => patchPage(slot, { download: null })}>
            <CircleAlert size={12} aria-hidden />
            Couldn&apos;t download {download.name}
            <X className="chat-stage-chip-x" size={10} aria-hidden />
          </button>
        )
      )}
      {!editing && home && awayFromHome(at, home) && (
        <button type="button" className="chat-stage-chip" aria-label="Home" title={`Home · ${shownAddress(home, root)}`} onClick={() => actions.go(home)}>
          <House size={12} aria-hidden />
        </button>
      )}
      {(loading || stalled) && <span className="chat-stage-progress" data-stalled={stalled || undefined} aria-hidden />}
    </div>
  );
}
