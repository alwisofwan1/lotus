/**
 * Arrow keys in the Code rail, the way a file tree or a browser's tab groups answer them.
 *
 * Up/Down (and Home/End) move focus between the rows a person can see: folder names, group heads
 * and pane rows. Anything inside a collapsed folder or a folded group is `inert`, so it is skipped.
 * Left folds the group or folder under focus, or from a row inside a group goes to that group's
 * head; Right unfolds. Enter and Space stay the buttons' own.
 *
 * DOM-level on purpose: the rail already writes the state on the elements (`aria-expanded`,
 * `data-open`), and reading it back keeps this a single handler on the list.
 */

const FOCUSABLE = ".ws-rail-group-name, button.ws-rail-item";

export interface RailKeyActions {
  toggleFrame: (frameId: string) => void;
  toggleWorkspace: (workspaceId: string) => void;
  /** Where Up goes from the first row: the search field. */
  focusSearch?: () => void;
}

/** The first row a person can see, for the search field's ArrowDown. */
export function focusFirstRailTarget(list: HTMLElement | null): void {
  if (list) visibleTargets(list)[0]?.focus();
}

function visibleTargets(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert]"));
}

/** Handles one keydown on the rail list; returns true when the key was the rail's. */
export function handleRailKey(event: React.KeyboardEvent<HTMLElement>, list: HTMLElement | null, actions: RailKeyActions): boolean {
  if (!list || event.altKey || event.metaKey || event.ctrlKey) return false;
  const current = event.target as HTMLElement;
  if (!current.matches?.(FOCUSABLE)) return false;
  const targets = visibleTargets(list);
  const index = targets.indexOf(current);
  if (index < 0) return false;

  const focus = (el: HTMLElement | undefined) => {
    if (!el) return false;
    el.focus();
    return true;
  };
  const folderId = current.dataset.folderId;
  const frameId = current.dataset.frameId;
  const expanded = folderId
    ? current.closest(".ws-rail-folder")?.getAttribute("data-open") === "true"
    : current.getAttribute("aria-expanded") === "true";

  let handled = false;
  switch (event.key) {
    case "ArrowDown":
      handled = focus(targets[index + 1]);
      break;
    case "ArrowUp":
      handled = index === 0 && actions.focusSearch ? (actions.focusSearch(), true) : focus(targets[index - 1]);
      break;
    case "Home":
      handled = focus(targets[0]);
      break;
    case "End":
      handled = focus(targets.at(-1));
      break;
    case "ArrowLeft":
      if (frameId && expanded) actions.toggleFrame(frameId);
      else if (folderId && expanded) actions.toggleWorkspace(folderId);
      else focus(current.closest(".ws-rail-card")?.querySelector<HTMLElement>(".ws-rail-card-head") ?? undefined);
      handled = true;
      break;
    case "ArrowRight":
      if (frameId && !expanded) actions.toggleFrame(frameId);
      else if (folderId && !expanded) actions.toggleWorkspace(folderId);
      handled = true;
      break;
  }
  if (handled) event.preventDefault();
  return handled;
}
