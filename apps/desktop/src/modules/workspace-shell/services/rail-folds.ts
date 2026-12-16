/**
 * Which rail groups (Frames) are folded, kept across restarts.
 *
 * A view preference, like `jump-recent.ts`: per window, in localStorage, so losing it only costs
 * the folds. It holds Frame ids and nothing else, never a pane or a path. A Frame that was deleted
 * leaves its id behind; the list is capped so those leftovers cannot grow without bound.
 */

export const RAIL_FOLDS_KEY = "lotus.workspace-shell.rail-folds.v1";
const MAX_FOLDS = 200;

type FoldStore = Pick<Storage, "getItem" | "setItem">;

const defaultStore = (): FoldStore | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

/** The folded Frame ids. Anything unreadable is "nothing folded", never a throw on boot. */
export function readRailFolds(store: FoldStore | undefined = defaultStore()): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(store?.getItem(RAIL_FOLDS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Fold or unfold one Frame; returns the new set. The newest folds survive the cap. */
export function toggleRailFold(
  folds: ReadonlySet<string>,
  frameId: string,
  store: FoldStore | undefined = defaultStore(),
): ReadonlySet<string> {
  const next = folds.has(frameId) ? [...folds].filter((id) => id !== frameId) : [...folds, frameId];
  const kept = next.slice(-MAX_FOLDS);
  try {
    store?.setItem(RAIL_FOLDS_KEY, JSON.stringify(kept));
  } catch {
    // A full or blocked store only costs persistence; the fold still happens on screen.
  }
  return new Set(kept);
}
