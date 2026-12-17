"use client";
import { useSyncExternalStore } from "react";

/**
 * The Top Bar's Focus-only slot: an element that exists only while a Space is in Focus, between the
 * Spaces and the Dock. Focus controls (pane thumbnails, Add, the Space popover) portal into it, so
 * they appear and vanish with Focus and the Top Bar itself never learns about them.
 *
 * Module-level (same pattern as the other canvas stores): the Top Bar sets it through a ref callback,
 * a control anywhere in the tree reads it with `useSpaceFocusSlot`.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

export const canvasSpaceFocusSlot = {
  get: (): HTMLElement | null => slot,
  /** Ref callback for the slot element. */
  set(el: HTMLElement | null): void {
    if (slot === el) return;
    slot = el;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Ref callback for the Top Bar's slot element (a plain function, so it reads as a callback, not a ref). */
export function attachSpaceFocusSlot(el: HTMLElement | null): void {
  canvasSpaceFocusSlot.set(el);
}

/** The slot element while a Space is in Focus, else null: `createPortal(child, slot)` when non-null. */
export function useSpaceFocusSlot(): HTMLElement | null {
  return useSyncExternalStore(canvasSpaceFocusSlot.subscribe, canvasSpaceFocusSlot.get, () => null);
}
