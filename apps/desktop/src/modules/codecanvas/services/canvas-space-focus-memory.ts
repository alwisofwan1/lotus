/**
 * Which Space a canvas was left in Focus, so opening the canvas again opens that Space in Focus (with its
 * minimize / maximize controls) instead of a board that only looks like it. Written when the user enters or
 * leaves Focus, never on unmount: closing the canvas is not leaving the Space.
 */
const PREFIX = "lotus.canvas.spaceFocus.v1:";

export function rememberedSpaceFocus(canvasKey: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + canvasKey) || null;
  } catch {
    return null;
  }
}

export function rememberSpaceFocus(canvasKey: string, frameId: string | null): void {
  try {
    if (frameId) window.localStorage.setItem(PREFIX + canvasKey, frameId);
    else window.localStorage.removeItem(PREFIX + canvasKey);
  } catch {
    // Storage blocked or full: the canvas just opens on the board next time.
  }
}
