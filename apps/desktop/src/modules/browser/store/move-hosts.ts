"use client";

// A page goes from Chat to Code and back without loading again (mockups/browser-move-page.html, A).
// Chat and Code each say where a page can go there; this module knows neither of them.

import { useEffect, useRef } from "react";

import { browserAt, browserOfSlot, browserPage, type PageId } from "../domain/page-id";
import { adoptNotes } from "./design-notes-store";
import { moveBack, moveTab } from "./preview-tabs-store";

type Place = PageId["place"];
export const PLACE_NAME: Record<Place, string> = { chat: "Chat", code: "Code", canvas: "Canvas" };

/** Where a page can go in Chat, or in Code. `id`: the chat, or the Browser pane. */
export interface MoveHost {
  /** What a page would go to now, by name; null: nothing is open there. */
  next: () => string | null;
  /** Makes that place ready and says which it is. */
  make: () => string | null;
  /** Who the notes on a page there are for. */
  owner: (id: string) => string;
  /** Lotus goes there, and the browser is on screen. */
  show: (id: string) => void;
  /** Its page went back where it came from. */
  left?: (id: string) => void;
}
const hosts = new Map<Place, MoveHost>();

/** Chat or Code says where a page can go there. */
export function useMoveHost(place: Place, host: MoveHost): void {
  const latest = useRef(host);
  useEffect(() => {
    latest.current = host;
  });
  useEffect(() => {
    const now: MoveHost = {
      next: () => latest.current.next(),
      make: () => latest.current.make(),
      owner: (id) => latest.current.owner(id),
      show: (id) => latest.current.show(id),
      left: (id) => latest.current.left?.(id),
    };
    hosts.set(place, now);
    return () => {
      if (hosts.get(place) === now) hosts.delete(place);
    };
  }, [place]);
}

/** The button that moves a page, as it is now. */
export interface MoveOffer {
  label: string;
  hint: string;
  /** Null: there is nothing to move, or nowhere to go. */
  go: (() => void) | null;
}

function arrive(slot: string): void {
  const page = browserPage(browserOfSlot(slot));
  if (!page) return;
  const host = hosts.get(page.place);
  if (!host) return;
  adoptNotes(slot, host.owner(page.id));
  host.show(page.id);
}

/** Null: it has no other place to go. A Canvas page has logins of its own, so it stays there. */
export function moveOffer(slot: string, url: string | null): MoveOffer | null {
  const from = browserPage(browserOfSlot(slot))?.place;
  if (from === "canvas") return null;
  const to: Place = from === "code" ? "chat" : "code";
  const host = hosts.get(to);
  if (!host) return null;
  const label = `Move to ${PLACE_NAME[to]}`;
  const name = host.next();
  if (name === null) return { label, hint: `${label} · open a ${to === "chat" ? "chat" : "workspace"} there first`, go: null };
  const go = () => {
    const id = host.make();
    if (id !== null && moveTab(slot, browserAt({ place: to, id }))) arrive(slot);
  };
  return { label, hint: `${label} · ${name}. The page is not loaded again`, go: url ? go : null };
}

/** "Move back": the page that came to `browser` last goes back, and the human with it. */
export function goBack(browser: string): void {
  const page = moveBack(browser);
  if (!page) return;
  arrive(page.slot);
  const here = browserPage(browser);
  if (here) hosts.get(here.place)?.left?.(here.id);
}

// ── The Preview of a chat ──────────────────────────────────────────────────

/** A chat whose Preview must open as soon as the chat is on screen. */
let wanted: string | null = null;
const stages = new Set<() => void>();
export function wantStage(chat: string): void {
  wanted = chat;
  stages.forEach((look) => look());
}
/** `chat`: the one on screen that can show its Preview, or null. */
export function useStageWanted(chat: string | null, open: () => void): void {
  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  });
  useEffect(() => {
    if (!chat) return;
    const look = () => {
      if (wanted !== chat) return;
      wanted = null;
      latest.current();
    };
    look();
    stages.add(look);
    return () => void stages.delete(look);
  }, [chat]);
}
