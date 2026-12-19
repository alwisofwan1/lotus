// Command sheet model — the row shape, its groups and its colours.
//
// Split out of command-sheet-items.ts so the catalog (what rows exist) and the filter (which rows a
// query shows, in what order) can both depend on it without depending on each other.

import type { LucideIcon } from "lucide-react";
import type { CanvasCommand } from "./canvas-command";

export type SheetAction =
  | { kind: "command"; command: CanvasCommand }
  | {
      kind: "custom";
      run: () => void;
      /** The row only prepares the bar for typing (it is not a result): leave the sheet and the query alone. */
      keepOpen?: boolean;
      /** ⌘↵ / Ctrl+↵ on this row, with the words the active row shows for it ("open in Tasks"). */
      alt?: { run: () => void; hint: string };
    };

/**
 * Visual grouping. Order here is the render + keyboard-nav order (see GROUP_ORDER).
 *
 * `send` is the merge's own group and always sorts last: it holds exactly one row, "send what you
 * typed", which is what keeps the sheet from ever standing between the user and the NL pipeline.
 * The bar's primary job is free-form prose, so the escape hatch is a visible row rather than a
 * remembered keystroke.
 */
export type SheetGroup = "launch" | "adopt" | "factory" | "tasks" | "files" | "create" | "selection" | "navigate" | "send";

export const GROUP_ORDER: Record<SheetGroup, number> = { launch: 0, adopt: 1, factory: 2, tasks: 3, files: 4, create: 5, selection: 6, navigate: 7, send: 8 };
export const GROUP_LABEL: Record<SheetGroup, string> = {
  launch: "Launch",
  // Not "Adopt", which is already the verb on every row here. The header answers the question the
  // rows do not: where did these come from? They are cells this project's machine is running right
  // now — most often started from the phone — not anything this canvas made.
  adopt: "Already running",
  // Runs the Factory already has. A row places one on the canvas, or opens one that waits for you
  // in the Dock; it starts nothing.
  factory: "Factory",
  // Tasks the tracker board already has (board 18): a row places one as a linked Task node.
  tasks: "Tasks",
  // Files of the project root, found by what is typed: a row places a File Node (S3).
  files: "Files",
  create: "Create",
  selection: "This node",
  navigate: "Go to",
  // No header: one row, already set apart by the rule above it.
  send: "",
};

/**
 * The right-aligned category tag. Coarser than the group on purpose — the group tells you where a
 * row sits in the list, the tag tells you what will happen to your canvas if you press Enter.
 * "Go to" splits across two of them, which is the whole reason this is not derived from the group:
 * opening Settings changes the app, focusing a node moves the camera.
 */
export type SheetTag = "AGENT" | "ADD" | "APP" | "GO" | "NODE" | "SEND";

/** Per-item identity hue — sourced from the active theme's node/status tokens so every icon
 *  tile recolours with the Artisan theme instead of carrying a hardcoded colour. */
export const HUE = {
  agent: "var(--canvas-node-agent)",
  task: "var(--canvas-node-task)",
  note: "var(--canvas-node-note)",
  info: "var(--canvas-node-info)",
  accent: "var(--canvas-accent)",
  warn: "var(--canvas-status-blocked)",
  danger: "var(--canvas-status-error)",
  music: "var(--canvas-node-music, #f472b6)",
} as const;

export interface SheetItem {
  id: string;
  title: string;
  detail: string;
  keywords: string;
  action: SheetAction;
  group: SheetGroup;
  tag: SheetTag;
  Icon: LucideIcon;
  hue: string;
  tone?: "danger";
  /** ⇥ on the row: changes what it runs on (the Claude row's account). */
  cycle?: () => void;
  /** With `cycle`: the account ⇥ picked; null = the default. */
  account?: string | null;
  /** A small pill for a state worth seeing before Enter (a Factory run that is Working, Needs you…). */
  status?: { label: string; tone: "ok" | "warn" | "danger" };
  /** Set by the filter on a group's first row: how many more rows that group had but did not show. */
  more?: number;
}

/** What Enter does on a row, said on the active row in place of a tag on every row. */
export const TAG_VERB: Record<SheetTag, string> = { AGENT: "Start", ADD: "Add", APP: "Open", GO: "Go", NODE: "Run", SEND: "Send" };
