"use client";

// All sizes: the page read at the width of a phone, a tablet and a desktop. The live page takes each
// size for a moment, unseen (browser_preview/proof/fit.rs), so logins and typed words stay. Kept in
// memory only, as before / after is.

import { useSyncExternalStore } from "react";

import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import { readPageProof, setEmbeddedBrowserPreviewVisible } from "@/lib/tauri/browser-preview";
import { samePage } from "../domain/page-proof";
import { readSizedPage, SIZES, tookSize, type SizedPage } from "../domain/page-sizes";
import { hideSteps } from "./agent-steps-store";
import { hideProof } from "./page-proof-store";

export interface SizedShot {
  page: SizedPage;
  /** Object URLs, from the top of the page down. */
  pictures: string[];
}
export interface SizeCheck {
  id: string;
  slot: string;
  /** When it was asked for: it belongs to the turn of that moment. */
  at: number;
  shots: Partial<Record<DeviceMode, SizedShot>>;
  state: "reading" | "done" | "failed";
}

/** Pictures kept: a check older than these is gone. */
const MAX_CHECKS = 4;
/** The page box and the hidden browser come to rest first. */
const REST_MS = 80;
/** A hot reload lands a moment after the agent stops. */
export const SETTLE_MS = 1500;

let checks: readonly SizeCheck[] = [];
let shown: { slot: string; id: string } | null = null;
/** Browsers whose page has another size right now. */
let busy: ReadonlySet<string> = new Set();
/** The page the agent was asked to fix, per browser. */
const asked = new Map<string, string>();
const readers = new Set<() => void>();
const tell = () => readers.forEach((read) => read());
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const drop = (check: SizeCheck) => Object.values(check.shots).forEach((shot) => shot.pictures.forEach((url) => URL.revokeObjectURL(url)));
const find = (id: string) => checks.find((it) => it.id === id);
const put = (id: string, change: Partial<SizeCheck>) => {
  checks = checks.map((it) => (it.id === id ? { ...it, ...change } : it));
  tell();
};
const remove = (id: string) => {
  const check = find(id);
  if (!check) return;
  checks = checks.filter((it) => it !== check);
  drop(check);
};

async function read(id: string, slot: string, url: string | null = null): Promise<void> {
  // One that was closed halfway still puts the page back.
  while (busy.has(slot)) await wait(REST_MS);
  busy = new Set(busy).add(slot);
  tell();
  try {
    await wait(REST_MS);
    // Its own step, awaited: a page that moves away halfway would lose its size.
    if (shown?.id === id) await setEmbeddedBrowserPreviewVisible(slot, false);
    for (const mode of SIZES) {
      // Closed meanwhile: leave the page alone.
      if (!find(id)) return;
      const { width, height } = VIEWPORT_PRESETS[mode];
      const got = readSizedPage(await readPageProof(slot, [], true, { width, height, zoom: 1, check: true }));
      const check = find(id);
      if (!check) return;
      if (!got || got.pictures.length === 0 || !tookSize(got.page, mode) || (url !== null && !samePage(url, got.page.url))) throw new Error(`no reading at ${mode} size`);
      url = got.page.url;
      put(id, { shots: { ...check.shots, [mode]: { page: got.page, pictures: got.pictures.map((blob) => URL.createObjectURL(blob)) } } });
    }
    put(id, { state: "done" });
  } catch (reason) {
    // A page too long, one that went away, not a Mac.
    console.warn("[Preview]", "all sizes", reason);
    if (find(id)) put(id, { state: "failed" });
  } finally {
    busy = new Set([...busy].filter((it) => it !== slot));
    tell();
  }
}

function begin(slot: string): SizeCheck {
  const check: SizeCheck = { id: crypto.randomUUID(), slot, at: Date.now(), shots: {}, state: "reading" };
  const kept = [...checks, check];
  const old = kept.slice(0, -MAX_CHECKS).filter((it) => it.id !== shown?.id);
  old.forEach(drop);
  checks = kept.filter((it) => !old.includes(it));
  return check;
}

/** Reads the page anew and shows it, in place of the page. */
export function openSizes(slot: string): void {
  hideProof(slot);
  hideSteps(slot);
  asked.delete(slot);
  // Asked again within the same reading: that one is as new as another would be.
  const now = checks.findLast((it) => it.slot === slot && it.state === "reading");
  if (now) return showSizes(now);
  const check = begin(slot);
  shown = { slot, id: check.id };
  tell();
  void read(check.id, slot);
}

export function showSizes(check: SizeCheck): void {
  hideProof(check.slot);
  hideSteps(check.slot);
  shown = { slot: check.slot, id: check.id };
  tell();
}

export function hideSizes(slot: string): void {
  if (shown?.slot !== slot) return;
  const { id } = shown;
  shown = null;
  // Half a check says nothing.
  if (find(id)?.state !== "done") remove(id);
  tell();
}

export function sizesAsked(slot: string, url: string): void {
  asked.set(slot, url);
}
/** The agent's work is over: did it fix what it was asked to? */
export async function sizesAgain(slot: string): Promise<void> {
  const url = asked.get(slot);
  if (url === undefined) return;
  asked.delete(slot);
  await wait(SETTLE_MS);
  if (busy.has(slot)) return;
  const open = shown?.slot === slot;
  const check = begin(slot);
  if (open) shown = { slot, id: check.id };
  await read(check.id, slot, url);
  // Nobody asked to see this one: a failure is not news.
  if (!open && find(check.id)?.state === "failed") remove(check.id);
  tell();
}

/** The page has another size now: Lotus must not place it until this is over. */
export const sizesBusy = (slot: string): boolean => busy.has(slot);
export const useSizesBusy = (slot: string): boolean => useSyncExternalStore(subscribe, () => busy.has(slot), () => false);
const none: readonly SizeCheck[] = [];
export const useSizeChecks = (): readonly SizeCheck[] => useSyncExternalStore(subscribe, () => checks, () => none);
export const useShownSizes = (slot: string): SizeCheck | null => useSyncExternalStore(subscribe, () => (shown?.slot === slot ? (find(shown.id) ?? null) : null), () => null);

export function resetSizesForTest(): void {
  checks.forEach(drop);
  checks = [];
  shown = null;
  busy = new Set();
  asked.clear();
  tell();
}
