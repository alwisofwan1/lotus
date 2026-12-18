/**
 * Is a menu or dialog open on the page? A closed `<details>` keeps its menu in the DOM (a Chat
 * title's actions menu does), so a match inside one does not count: it is not open.
 */
export function canvasOverlayOpen(selector = '[role="menu"], [role="dialog"]'): boolean {
  for (const el of Array.from(document.querySelectorAll(selector))) {
    if (!el.closest("details:not([open])")) return true;
  }
  return false;
}
