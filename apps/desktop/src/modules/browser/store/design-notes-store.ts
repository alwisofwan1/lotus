"use client";

// Design Mode notes waiting in a composer. One list for the app: Chat reads it by chat, Code by the
// agent the notes go to, and each Preview by its browser. The page holds the elements, this holds
// the words, the changes and the pictures, so notes outlive a reload of the page.

import { useMemo, useSyncExternalStore } from "react";

import { captureEmbeddedBrowserPreview, designCommand } from "@/lib/tauri/browser-preview";
import { isBareNote, notePick, shotCrop, type DesignReport, type Shoot } from "../domain/design-notes";
import type { Pick } from "../domain/preview";
import { savePastedAttachment } from "@/modules/chat/runtime/chat-runtime-client";
import { proofBefore } from "./page-proof-store";

interface NoteTarget {
  /** The browser the notes are on. */
  slot: string;
  /** Whose composer they wait in. */
  owner: string;
  /** The thread (a UUID) whose attachment folder keeps the pictures. */
  saveTo: string;
}

const NONE: readonly Pick[] = [];
let notes: readonly Pick[] = NONE;
let shownCard: string | null = null;
/** Sent or removed. The page may still have one more message about them on its way. */
const gone = new Set<string>();
const shots = new Map<string, Promise<void>>();
const readers = new Set<() => void>();

/** Per browser: the numbers its page was told, and the newest thing the page said (`rev`). */
const told = new Map<string, string>();
const heard = new Map<string, number>();
/** Browsers whose page still shows what sent notes tried out. */
const tryOuts = new Set<string>();

const quietly = (action: Promise<unknown>) => void action.catch((reason: unknown) => console.warn("[Preview]", "design notes", reason));

const set = (next: readonly Pick[]) => {
  const slots = new Set([...notes, ...next].flatMap((pick) => pick.note?.slot ?? []));
  notes = next;
  readers.forEach((read) => read());
  // The pins count as the composer does. A page note missing here was sent, unless it is newer
  // than the last thing the page said.
  for (const slot of slots) {
    const numbers = numbersOf(slot);
    const now = JSON.stringify(numbers);
    if (now === (told.get(slot) ?? "{}")) continue;
    told.set(slot, now);
    quietly(designCommand(slot, { do: "keep", numbers, seen: heard.get(slot) ?? 0 }));
  }
};
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};
const all = () => notes;
const none = () => NONE;

const ofOwner = (list: readonly Pick[], owner: string | null) => list.filter((pick) => pick.note?.owner === owner);
export const slotNotes = (slot: string, list = notes) => list.filter((pick) => pick.note?.slot === slot);

/** The notes waiting for one chat or agent, in the order they are numbered. */
export function useNotesFor(owner: string | null): readonly Pick[] {
  const list = useSyncExternalStore(subscribe, all, none);
  return useMemo(() => ofOwner(list, owner), [list, owner]);
}

/** The note whose card is open on its page. */
export function useOpenNote(): string | null {
  return useSyncExternalStore(subscribe, () => shownCard, () => null);
}

/** The numbers one browser's pins show. */
export function numbersOf(slot: string, list = notes): Record<string, number> {
  return Object.fromEntries(slotNotes(slot, list).map((pick) => [pick.id, ofOwner(list, pick.note?.owner ?? null).indexOf(pick) + 1]));
}

/** What the page says now: its notes replace the ones held for this browser. */
export function takeDesign(target: NoteTarget, report: DesignReport): void {
  heard.set(target.slot, report.rev);
  shownCard = report.open;
  const held = new Map(slotNotes(target.slot).map((pick) => [pick.id, pick]));
  const said = new Map(report.notes.filter((note) => !gone.has(note.id)).map((note) => [note.id, notePick(note, target, held.get(note.id))]));
  const kept = notes.flatMap((pick) => (pick.note?.slot === target.slot ? (said.get(pick.id) ?? []) : pick));
  set([...kept, ...[...said.values()].filter((pick) => !held.has(pick.id))]);
  if (report.shoot) shoot(target, report.shoot);
}

/** This browser works for another agent now: its notes wait there. */
export function adoptNotes(slot: string, owner: string): void {
  set(notes.map((pick) => (pick.note?.slot === slot && pick.note.owner !== owner ? { ...pick, note: { ...pick.note, owner } } : pick)));
}

/** Takes the element's picture while the page draws nothing over it, then lets the card show. */
function shoot({ slot, saveTo }: NoteTarget, asked: Shoot): void {
  const crop = shotCrop(asked);
  const taken = (crop ? captureEmbeddedBrowserPreview(slot, crop) : Promise.resolve(null)).catch(() => null);
  const saved = taken.then(async (image) => {
    quietly(designCommand(slot, { do: "shot", id: asked.id }));
    if (!image) return;
    const name = `${notes.find((pick) => pick.id === asked.id)?.tag ?? "element"}.png`;
    const blob = await (await fetch(image)).blob();
    const attachment = await savePastedAttachment(saveTo, new File([blob], name, { type: blob.type }));
    set(notes.map((pick) => (pick.id === asked.id ? { ...pick, images: [{ name, content: image }], attachments: [attachment] } : pick)));
  });
  // A note without its picture is still a note.
  shots.set(asked.id, saved.catch((reason: unknown) => console.warn("[Preview]", "note picture", reason)).finally(() => shots.delete(asked.id)));
}

const SHOT_WAIT_MS = 1500;
/** The notes as they go out: a picture on its way is waited for, a little. */
export async function notesToSend(owner: string): Promise<readonly Pick[]> {
  const waiting = ofOwner(notes, owner).flatMap((pick) => shots.get(pick.id) ?? []);
  if (waiting.length > 0) await Promise.race([Promise.all(waiting), new Promise((resolve) => setTimeout(resolve, SHOT_WAIT_MS))]);
  return ofOwner(notes, owner);
}

/** They left with a message. The Preview tells the page, which keeps their look until the code has it. */
export function notesSent(picks: readonly Pick[], sent: { message: string | null; only: boolean } = { message: null, only: false }): void {
  // The page as it is now, for before / after.
  void proofBefore(picks, sent);
  picks.forEach((pick) => pick.note && tryOuts.add(pick.note.slot));
  letGo(picks);
}

function letGo(picks: readonly Pick[]): void {
  if (picks.length === 0) return;
  const ids = new Set(picks.map((pick) => pick.id));
  ids.forEach((id) => gone.add(id));
  set(notes.filter((pick) => !ids.has(pick.id)));
}

/** The person took them back: the page goes back to its own look. */
export function removeNotes(picks: readonly Pick[]): void {
  for (const slot of new Set(picks.flatMap((pick) => pick.note?.slot ?? []))) {
    const ids = picks.filter((pick) => pick.note?.slot === slot).map((pick) => pick.id);
    quietly(designCommand(slot, { do: "remove", ids }));
  }
  letGo(picks);
}

/** The work is over: the page shows what the code gives, without the try-outs. */
export function settleNotes(slot: string): void {
  if (tryOuts.delete(slot)) quietly(designCommand(slot, { do: "settle" }));
}

/** Press and hold in the list: the pages without the changes. */
export function showOriginal(picks: readonly Pick[], on: boolean): void {
  for (const slot of new Set(picks.flatMap((pick) => pick.note?.slot ?? []))) quietly(designCommand(slot, { do: "original", on }));
}

/** A new document knows nothing: it is told everything again. */
export function newPage(slot: string): void {
  heard.delete(slot);
  tryOuts.delete(slot);
  told.set(slot, JSON.stringify(numbersOf(slot)));
}

/** Picking stopped: a note that asks nothing goes, as when its card closes. */
export function dropBareNotes(slot: string): void {
  removeNotes(slotNotes(slot).filter(isBareNote));
}

// ── Asks between a composer and a Preview ──────────────────────────────────
/** A note clicked in the list, until its Preview is there to show it. */
let toOpen: { slot: string; id: string; url: string } | null = null;
const openers = new Set<() => void>();
export function openNote(pick: Pick): void {
  if (!pick.note) return;
  toOpen = { slot: pick.note.slot, id: pick.id, url: pick.url };
  openers.forEach((open) => open());
}
export function takeOpenNote(slot: string): { id: string; url: string } | null {
  if (toOpen?.slot !== slot) return null;
  const ask = toOpen;
  toOpen = null;
  return ask;
}
export function onOpenNote(open: () => void): () => void {
  openers.add(open);
  return () => void openers.delete(open);
}

/** `trusted`: the key press came from a page on this machine; another site could make it up. */
type NoteComposer = (trusted: boolean) => void;
const composers = new Map<string, NoteComposer>();
/** ⌘Enter in a card: the composer sends what it holds, or only takes the caret. */
export function onSendNotes(owner: string, composer: NoteComposer): () => void {
  composers.set(owner, composer);
  return () => void (composers.get(owner) === composer && composers.delete(owner));
}
export function sendNotesOf(slot: string, trusted: boolean): void {
  const owner = slotNotes(slot)[0]?.note?.owner;
  if (owner) composers.get(owner)?.(trusted);
}

export function resetDesignNotesForTest(): void {
  gone.clear();
  shots.clear();
  composers.clear();
  toOpen = null;
  shownCard = null;
  set(NONE);
  told.clear();
  heard.clear();
  tryOuts.clear();
}
