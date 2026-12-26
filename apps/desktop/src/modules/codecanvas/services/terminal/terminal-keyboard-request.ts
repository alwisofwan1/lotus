import { isTerminalKeyTarget } from "../canvas-keyboard-guard";

/**
 * Who gets the keyboard when a Canvas Terminal opens or restarts.
 *
 * The command that opens the terminal runs before its xterm exists, so it leaves a request here and
 * the terminal claims it once it can take keys. A request expires, so a slow start never pulls the
 * caret away from what the user has moved on to. A restored board leaves no request at all.
 */
const REQUEST_TTL_MS = 3_000;
const requests = new Map<string, number>();

export function requestTerminalKeyboard(nodeId: string): void {
  requests.set(nodeId, Date.now() + REQUEST_TTL_MS);
}

export function hasTerminalKeyboardRequest(nodeId: string): boolean {
  const expiresAt = requests.get(nodeId);
  if (expiresAt === undefined) return false;
  if (Date.now() <= expiresAt) return true;
  requests.delete(nodeId);
  return false;
}

export function clearTerminalKeyboardRequest(nodeId: string): void {
  requests.delete(nodeId);
}

/** True while the caret is in a text field or an editor. A terminal does not count: see the claim. */
export function isWritingInField(doc: Document = document): boolean {
  const active = doc.activeElement;
  if (!(active instanceof HTMLElement) || isTerminalKeyTarget(active)) return false;
  return active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable === true;
}
