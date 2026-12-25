"use client";

// Before / after: a reading of the page when notes are sent, one when the work is over, and what is
// different. Kept in memory only: the pictures are of a page that has moved on after a restart.

import { useSyncExternalStore } from "react";

import { readPageProof } from "@/lib/tauri/browser-preview";
import { changeKey, compareProof, readProof, restless, samePage, sameWindow, seenChanges, type AskedNote, type PageChange, type PageRead } from "../domain/page-proof";
import { chatOfSlot } from "../domain/preview-tabs";
import type { Pick } from "../domain/preview";

export interface Shot {
  page: PageRead;
  /** Object URLs, from the top of the page down: a long page comes in parts. */
  pictures: string[];
}
export interface PageProof {
  id: string;
  /** The browser it is about. */
  slot: string;
  url: string;
  /** The message the notes went with, where a chat shows it. */
  message: string | null;
  /** The notes were all that was asked: no other words went with them. */
  only: boolean;
  before: Shot;
  /** Null until the work is over. */
  after: Shot | null;
  changes: PageChange[];
}

/** Pictures kept: a proof older than these is gone. */
const MAX_PROOFS = 8;
/** A hot reload lands a moment after the agent stops: how long to look for it. */
export const LOOKS = 7;
export const LOOK_MS = 600;

let proofs: readonly PageProof[] = [];
let showing: { slot: string; id: string } | null = null;
const asked = new Map<string, { notes: AskedNote[]; marks: string[][] }>();
/** One look at a time per browser; a newer one stops the older. */
const turns = new Map<string, number>();
const readers = new Set<() => void>();
const tell = () => readers.forEach((read) => read());
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};
const drop = (shot: Shot | null) => shot?.pictures.forEach((url) => URL.revokeObjectURL(url));
const free = (proof: PageProof) => {
  asked.delete(proof.id);
  drop(proof.before);
  drop(proof.after);
};
const put = (proof: PageProof) => {
  proofs = proofs.map((it) => (it.id === proof.id ? proof : it));
  tell();
};
const nextTurn = (slot: string) => {
  const turn = (turns.get(slot) ?? 0) + 1;
  turns.set(slot, turn);
  return turn;
};

type Size = { width: number; height: number; zoom: number } | null;
async function look(slot: string, marks: string[][], picture: true, size?: Size): Promise<Shot | null>;
async function look(slot: string, marks: string[][], picture: false, size?: Size): Promise<PageRead | null>;
async function look(slot: string, marks: string[][], picture: boolean, size: Size = null): Promise<Shot | PageRead | null> {
  const read = readProof(await readPageProof(slot, marks, picture, size));
  if (!read) return null;
  if (!picture) return read.page;
  return read.pictures.length === 0 ? null : { page: read.page, pictures: read.pictures.map((blob) => URL.createObjectURL(blob)) };
}

/** Notes leave with a message: the page as it is, before anyone works on it. */
export async function proofBefore(picks: readonly Pick[], sent: { message: string | null; only: boolean }): Promise<void> {
  const numbered = picks.map((pick, i) => ({ pick, n: i + 1 }));
  for (const slot of new Set(picks.flatMap((pick) => pick.note?.slot ?? []))) {
    const here = numbered.filter(({ pick }) => pick.note?.slot === slot);
    // Work on the last notes is over for this browser: what it shows now is the new "before".
    nextTurn(slot);
    try {
      const shot = await look(slot, here.map(({ pick }) => pick.note!.els.map((el) => el.selector)), true);
      if (!shot) continue;
      // Notes on another page: its look is not on screen, so it cannot be kept.
      const notes = here.filter(({ pick }) => samePage(pick.url, shot.page.url));
      if (notes.length === 0) {
        drop(shot);
        continue;
      }
      const proof: PageProof = { id: crypto.randomUUID(), slot, url: shot.page.url, message: sent.message, only: sent.only, before: shot, after: null, changes: [] };
      asked.set(proof.id, {
        notes: notes.map(({ pick, n }) => ({ n, els: pick.note!.els })),
        marks: notes.map(({ pick }) => pick.note!.els.map((el) => el.selector)),
      });
      // Marks count the notes of this page only.
      const place = new Map(notes.map((note, i) => [here.indexOf(note), i]));
      const remark = (node: PageRead["root"]): void => {
        if (!node) return;
        if (node.m) node.m = node.m.flatMap((n) => place.get(n) ?? []);
        node.c.forEach(remark);
      };
      remark(shot.page.root);
      // One still waiting for its "after" on this browser never gets one now.
      proofs.filter((it) => it.slot === slot && !it.after).forEach(free);
      const kept = [...proofs.filter((it) => it.slot !== slot || it.after), proof];
      kept.slice(0, -MAX_PROOFS).forEach(free);
      proofs = kept.slice(-MAX_PROOFS);
      if (showing && !proofs.some((it) => it.id === showing?.id)) showing = null;
      tell();
    } catch (reason) {
      // Notes work without it (a page too large, not a Mac).
      console.warn("[Preview]", "before / after", reason);
    }
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The work is over, or the page loaded again after it: the page as it is now, once it is at rest. */
export async function proofAfter(slot: string): Promise<void> {
  const last = proofs.findLast((it) => it.slot === slot);
  // Finished with something to show: later work is not this message's.
  if (!last || (last.after && seenChanges(last.changes).length > 0)) return;
  const ask = asked.get(last.id);
  if (!ask) return;
  const turn = nextTurn(slot);
  const over = () => turns.get(slot) !== turn;
  try {
    let key = "";
    let seen: PageRead | null = null;
    for (let i = 0; i < LOOKS; i++) {
      await wait(LOOK_MS);
      if (over()) return;
      const now = await look(slot, [], false);
      if (over() || !now || !samePage(now.url, last.url)) return;
      const next = changeKey(last.before.page, now);
      const rested = seen !== null && next !== "" && next === key;
      [seen, key] = [now, next];
      if (rested) break;
    }
    // The browser was resized since: the page takes its earlier size again, or nothing would line up.
    const was = last.before.page;
    const size = was.view > 0 && seen && !sameWindow(was, seen) ? { width: was.width, height: was.view, zoom: was.zoom } : null;
    if (size) {
      seen = await look(slot, [], false, size);
      await wait(LOOK_MS);
      if (over()) return;
    }
    const after = await look(slot, ask.marks, true, size);
    if (!after) return;
    if (over() || !samePage(after.page.url, last.url)) return drop(after);
    const moving = seen ? restless(seen, after.page) : undefined;
    drop(last.after);
    put({ ...last, after, changes: compareProof(last.before.page, after.page, ask.notes, moving) });
  } catch (reason) {
    // Its browser was closed, or is not loaded: a later load tries again.
    console.warn("[Preview]", "before / after", reason);
  }
}

/** The agent works again: a page that loads now shows that work, not the last message's. */
export function proofOver(slot: string): void {
  nextTurn(slot);
  const last = proofs.findLast((it) => it.slot === slot);
  if (last?.after) asked.delete(last.id);
}

// ── Showing it ─────────────────────────────────────────────────────────────
export function showProof(proof: PageProof): void {
  showing = { slot: proof.slot, id: proof.id };
  tell();
}
export function hideProof(slot: string): void {
  if (showing?.slot !== slot) return;
  showing = null;
  tell();
}

/** Closes it in any tab of `chat`. */
export function hideProofOf(chat: string): void {
  if (showing && chatOfSlot(showing.slot) === chat) hideProof(showing.slot);
}

const list = () => proofs;
const none: readonly PageProof[] = [];
export const useProofs = () => useSyncExternalStore(subscribe, list, () => none);
/** The proof a browser shows in place of its page. */
export const useShownProof = (slot: string): PageProof | null =>
  useSyncExternalStore(subscribe, () => (showing?.slot === slot ? (proofs.find((it) => it.id === showing?.id) ?? null) : null), () => null);
/** The newest one there is something to see in, for the browser's bar. */
export function useLatestProof(slot: string, url: string | null): PageProof | null {
  const last = useProofs().findLast((it) => it.slot === slot);
  return last?.after && url && samePage(last.url, url) && seenChanges(last.changes).length > 0 ? last : null;
}

export function resetProofsForTest(): void {
  proofs.forEach(free);
  proofs = [];
  showing = null;
  asked.clear();
  turns.clear();
  tell();
}
