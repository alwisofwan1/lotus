"use client";
import { useSyncExternalStore } from "react";
import type { Node, NodeChange } from "@xyflow/react";
import { widenToGroups } from "./canvas-shape-groups";

/**
 * Where the user is in the groups of drawn shapes. `entered` is the group a double-click went into; `boxed` are the
 * shapes that one group box stands for, so they drop their own outline and knobs. Never saved. A module store, not
 * React state: the change handler reads it on every pointer move.
 */
let entered: string | null = null;
let boxed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };

export const canvasShapeGroupStore = {
  /** Set while a marquee is being drawn (React Flow's onSelectionStart / onSelectionEnd). */
  marquee: false,
  entered: (): string | null => entered,
  enter(id: string | null): void {
    if (id === entered) return;
    entered = id;
    tell();
  },
  setBoxed(ids: readonly string[]): void {
    if (ids.length === boxed.size && ids.every((id) => boxed.has(id))) return;
    boxed = new Set(ids);
    tell();
  },
  isBoxed: (id: string): boolean => boxed.has(id),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

export const useEnteredShapeGroup = (): string | null =>
  useSyncExternalStore(canvasShapeGroupStore.subscribe, canvasShapeGroupStore.entered, () => null);

export const useIsBoxedShape = (id: string): boolean =>
  useSyncExternalStore(canvasShapeGroupStore.subscribe, () => canvasShapeGroupStore.isBoxed(id), () => false);

/** Select and drag whole groups (widenToGroups), with where the user is now. */
export const wholeShapeGroups = (nodes: readonly Node[], changes: NodeChange<Node>[]): NodeChange<Node>[] =>
  widenToGroups(nodes, changes, entered, canvasShapeGroupStore.marquee);
