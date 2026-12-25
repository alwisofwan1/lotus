"use client";

// The steps agents took in the browsers. Lotus (Rust) keeps them, also for a chat that is not on
// screen; here is a copy of the lists somebody looks at, and their pictures. They belong to the chat:
// any of its Preview tabs may ask for them.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { listenAgentSteps, readAgentStepPicture, readAgentSteps, type AgentStep } from "@/lib/tauri/browser-agent-steps";
import { browserPreviewSlotSuffix } from "@/lib/tauri/browser-preview";
import { lastRun, type StepRun } from "../domain/agent-steps";
import { chatOfSlot } from "../domain/page-id";
import { hideProofOf } from "./page-proof-store";

/** The run a browser shows in place of its page. `at`: the step; null follows the newest. */
export interface ShownRun extends StepRun {
  slot: string;
  at: string | null;
}

const NONE: readonly AgentStep[] = [];
const lists = new Map<string, readonly AgentStep[]>();
/** One reading at a time per browser; one more after it when something changed meanwhile. */
const reading = new Map<string, "once" | "again">();
const pictures = new Map<string, Promise<string | null>>();
/** Where the newest message of a chat began, for the chip in its browser's bar. */
const newest = new Map<string, number>();
let shown: ShownRun | null = null;
let listening = false;

const readers = new Set<() => void>();
const tell = () => readers.forEach((read) => read());
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};

function forget(id: string): void {
  const picture = pictures.get(id);
  pictures.delete(id);
  void picture?.then((url) => url && URL.revokeObjectURL(url));
}

async function load(slot: string): Promise<void> {
  if (reading.has(slot)) return void reading.set(slot, "again");
  reading.set(slot, "once");
  try {
    const next = await readAgentSteps(slot);
    const kept = new Set(next.map((step) => step.id));
    lists.get(slot)?.forEach((step) => !kept.has(step.id) && forget(step.id));
    lists.set(slot, next);
    tell();
  } catch (reason) {
    console.warn("[Preview]", "agent steps", reason);
  }
  const again = reading.get(slot) === "again";
  reading.delete(slot);
  if (again) await load(slot);
}

function watch(slot: string): void {
  if (!listening) {
    listening = true;
    // For as long as the app runs, as the lists are.
    void listenAgentSteps((label) => {
      for (const known of lists.keys()) if (label.endsWith(browserPreviewSlotSuffix(known))) void load(known);
    });
  }
  if (lists.has(slot)) return;
  lists.set(slot, NONE);
  void load(slot);
}

export function useAgentSteps(tab: string | null): readonly AgentStep[] {
  const slot = tab && chatOfSlot(tab);
  useEffect(() => {
    if (slot) watch(slot);
  }, [slot]);
  const now = useCallback(() => (slot && lists.get(slot)) || NONE, [slot]);
  return useSyncExternalStore(subscribe, now, () => NONE);
}

/** An object URL, or null while it loads and when there is none. */
export function useStepPicture(slot: string, step: AgentStep): string | null {
  const [got, setGot] = useState<{ id: string; url: string | null } | null>(null);
  const { id, picture } = step;
  useEffect(() => {
    if (!picture) return;
    let live = true;
    if (!pictures.has(id)) pictures.set(id, readAgentStepPicture(chatOfSlot(slot), id).then((blob) => blob && URL.createObjectURL(blob), () => null));
    void pictures.get(id)?.then((url) => live && setGot({ id, url }));
    return () => {
      live = false;
    };
  }, [slot, id, picture]);
  return got?.id === id ? got.url : null;
}

/** The chat's newest message began then: the chip shows the steps since. */
export function noteNewestRun(tab: string, from: number | null): void {
  const slot = chatOfSlot(tab);
  if (from === null) newest.delete(slot);
  else newest.set(slot, from);
}
export function newestRun(tab: string): StepRun {
  const slot = chatOfSlot(tab);
  const from = newest.get(slot);
  return from === undefined ? lastRun(lists.get(slot) ?? NONE) : { from, to: null };
}

export function showSteps(tab: string, run: StepRun, at: string | null): void {
  const slot = chatOfSlot(tab);
  hideProofOf(slot);
  shown = { slot, from: run.from, to: run.to, at };
  tell();
}
export function hideSteps(slot: string): void {
  if (shown?.slot !== chatOfSlot(slot)) return;
  shown = null;
  tell();
}
export const useShownRun = (slot: string): ShownRun | null => useSyncExternalStore(subscribe, () => (shown?.slot === chatOfSlot(slot) ? shown : null), () => null);

export function resetAgentStepsForTest(): void {
  [...pictures.keys()].forEach(forget);
  lists.clear();
  reading.clear();
  newest.clear();
  shown = null;
  listening = false;
  tell();
}
