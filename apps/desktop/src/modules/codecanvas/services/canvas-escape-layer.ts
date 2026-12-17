/**
 * One Escape closes one layer. Node focus (a maximized pane in Space Focus) sits inside Space Focus, and
 * both listen for Escape on `window`, so without a shared signal the outer layer can see the same key.
 *
 * Checking "is a node focused?" from a ref is not enough: the inner listener's state update is flushed
 * as a discrete (sync) render in a microtask, and for a real key press the browser runs microtasks
 * between two listeners on the same target. By the time the outer listener runs, the ref can already
 * say "nothing focused", and one Escape closes both layers. Marking the event itself is order- and
 * timing-proof.
 */
const handled = new WeakSet<Event>();

/** The inner layer consumed this Escape. */
export function markEscapeHandled(event: Event): void {
  handled.add(event);
}

/** True when an inner layer already consumed this Escape. */
export function escapeWasHandled(event: Event): boolean {
  return handled.has(event);
}
