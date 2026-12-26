/** What sits in a terminal body and owns its own press: the xterm, controls, overlays, the Resume card. */
const OWN_PRESS = ".xterm, button, input, textarea, a, [role='status'], .canvas-dormant-card";

/**
 * True for a press on the empty edge around an xterm (the inset in canvas-space-split.css). That edge
 * belongs to the terminal too. The handler must also `preventDefault()`: focusing the xterm alone is
 * undone at once, because the browser then moves the focus to whatever was pressed.
 */
export function isTerminalEdgePress(event: { button: number; target: EventTarget | null }): boolean {
  return event.button === 0 && event.target instanceof Element && !event.target.closest(OWN_PRESS);
}
