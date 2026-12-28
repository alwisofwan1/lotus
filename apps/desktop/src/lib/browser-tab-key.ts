import { isTauri } from "@/lib/tauri/runtime";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";

/** Emitted by `browser_preview.rs`: Ctrl+Tab was pressed inside a page. */
export const BROWSER_TAB_KEY_EVENT = "browser-preview-tab-key";

/**
 * A page in a Lotus browser is a webview of its own, so Ctrl+Tab in it never reaches this window. It is
 * pressed again here, and whatever is on screen answers it as usual: the Canvas switches project, Code
 * switches pane. On `body`, never on the focused element: with no answer, a terminal there would send
 * the Tab to its agent.
 */
export function pressBrowserTabKey(shiftKey: boolean): void {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
}

export function installBrowserTabKey(): () => void {
  if (!isTauri()) return () => {};
  const listening = import("@tauri-apps/api/event").then(({ listen }) =>
    listen<{ shift: boolean }>(BROWSER_TAB_KEY_EVENT, (event) => pressBrowserTabKey(event.payload.shift)));
  listening.catch((error: unknown) => console.warn("[browser] Ctrl+Tab in a page is not heard", error));
  return () => { void listening.then(safeTauriUnlisten, () => {}); };
}
