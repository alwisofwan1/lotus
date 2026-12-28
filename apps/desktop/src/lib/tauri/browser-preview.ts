import { isTauri, tauriInvoke } from "@/lib/tauri/runtime";
import { toWindowRect } from "@/lib/ui-zoom";
import type { ViewChange } from "@/lib/browser-viewport";
import type { PageEntry } from "@/modules/browser/domain/page-problems";

// The Lotus browser engine behind Preview, the Chat and Code browsers and Canvas annotation.
// Labels start `lotus-browser-embed-`: the capability glob matches them (browser_preview.rs).

export interface BrowserPreview {
  label: string;
  url: string;
  reused: boolean;
  /** False while a local dev server is not listening yet: nothing was loaded, ask again later. */
  reachable: boolean;
}

export interface BrowserPreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function openBrowserPreviewWindow(url: string): Promise<BrowserPreview> {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return {
      label: "external-browser",
      url,
      reused: false,
      reachable: true,
    };
  }

  return tauriInvoke<BrowserPreview>("browser_preview_open_window", { url });
}

export async function openEmbeddedBrowserPreview(
  url: string,
  bounds: BrowserPreviewBounds,
  slot?: string,
  /** The folder a `file://` url may read from; required for one. */
  root?: string,
  page: BrowserPageId | null = null,
): Promise<BrowserPreview> {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return {
      label: "external-browser",
      url,
      reused: false,
      reachable: true,
    };
  }

  return tauriInvoke<BrowserPreview>("browser_preview_open", {
    url,
    bounds: toWindowRect(bounds),
    slot,
    root,
    page,
  });
}

/** Page zoom for a slot's browser: the bar's zoom, or the scale that fits a device frame. */
export async function setEmbeddedBrowserPreviewZoom(zoom: number, slot?: string): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_set_zoom", { zoom, slot });
}

/** Find on page: how many matches, and which one is current (from 0; -1 for none). */
export interface BrowserFindResult {
  count: number;
  index: number;
  /** More matches than were counted. */
  capped: boolean;
}

/** `step` 0 searches (again), 1 / -1 moves to the next / previous match. */
export async function findInEmbeddedBrowserPreview(query: string, step: 0 | 1 | -1, slot?: string): Promise<BrowserFindResult> {
  if (!isTauri()) return { count: 0, index: -1, capped: false };
  return tauriInvoke<BrowserFindResult>("browser_preview_find", { query, step, slot });
}

export async function clearEmbeddedBrowserPreviewFind(slot?: string): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_find_clear", { slot });
}

/** Opens the Web Inspector on the page in this slot (⌥⌘I). */
export async function inspectEmbeddedBrowserPreview(slot?: string): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_inspect", { slot });
}

/** The page's console, errors and requests after `since` (#375): its collector, read for the human. */
export async function readBrowserPageLogs(slot: string | undefined, since: number): Promise<{ url: string; entries: PageEntry[]; maxSeq: number } | null> {
  if (!isTauri()) return null;
  return tauriInvoke("browser_preview_page_logs", { slot, since });
}

/** The text the human selected on the shown page (#377); "" when nothing is, null outside Tauri. */
export async function readBrowserPageSelection(slot: string | undefined): Promise<string | null> {
  if (!isTauri()) return null;
  const got = await tauriInvoke<{ text?: string }>("browser_preview_page_selection", { slot });
  return got?.text ?? "";
}

export const BROWSER_PREVIEW_TITLE_EVENT = "browser-preview-title";

/** A page's `document.title`, on load and when it changes. */
export async function listenBrowserPreviewTitle(onTitle: (label: string, title: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; title: string }>(BROWSER_PREVIEW_TITLE_EVENT, (event) => onTitle(event.payload.label, event.payload.title));
}

export const BROWSER_FIND_KEY_EVENT = "browser-preview-find-key";

/** ⌘F was pressed inside a page: `label` is its browser's. */
export async function listenBrowserPreviewFindKey(onKey: (label: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string }>(BROWSER_FIND_KEY_EVENT, (event) => onKey(event.payload.label));
}

export const BROWSER_DOWNLOAD_EVENT = "browser-preview-download";

export interface BrowserDownload {
  label: string;
  id: string;
  /** The file's name in the Downloads folder. */
  name: string;
  phase: "started" | "finished" | "failed";
}

/** A download in a page: started, then finished or failed (#374). */
export async function listenBrowserDownload(onDownload: (download: BrowserDownload) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserDownload>(BROWSER_DOWNLOAD_EVENT, (event) => onDownload(event.payload));
}

/** "Show": the saved file, selected in Finder. */
export async function showBrowserDownload(id: string): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_show_download", { id });
}

export const BROWSER_DIALOG_EVENT = "browser-preview-dialog";

/** A page's alert, confirm or prompt (#374). The page waits until the human answers. */
export interface BrowserDialog {
  label: string;
  id: string;
  /** "media": the page asks for the camera, the microphone or both; the answer holds for the site until Lotus quits. */
  kind: "alert" | "confirm" | "prompt" | "media";
  message: string;
  /** A prompt's starting text. */
  value: string | null;
  /** Who asks: "localhost:3000". */
  origin: string;
  /** The agent whose step made the page ask, if one did. */
  agent: string | null;
  /** The page as it looked when it asked (a data URL), drawn under the floating card. */
  still?: string;
}

export type BrowserDialogNote = (BrowserDialog & { phase: "open" }) | { label: string; id: string; phase: "closed" };

export async function listenBrowserDialog(onNote: (note: BrowserDialogNote) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserDialogNote>(BROWSER_DIALOG_EVENT, (event) => onNote(event.payload));
}

/** Every question a page is asking now, for a Preview that mounts after one opened. */
export async function openBrowserDialogs(): Promise<BrowserDialog[]> {
  if (!isTauri()) return [];
  return tauriInvoke<BrowserDialog[]>("browser_preview_open_dialogs");
}

/** The human's answer: OK (with a prompt's text) or Cancel. */
export async function answerBrowserDialog(id: string, ok: boolean, text?: string): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_answer_dialog", { id, ok, text: text ?? null });
}

export const BROWSER_ZOOM_KEY_EVENT = "browser-preview-zoom-key";

/** ⌘+ / ⌘− / ⌘0 pressed inside a page: 1 in, -1 out, 0 back to 100%. */
export async function listenBrowserPreviewZoomKey(onKey: (label: string, step: 1 | -1 | 0) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; step: 1 | -1 | 0 }>(BROWSER_ZOOM_KEY_EVENT, (event) => onKey(event.payload.label, event.payload.step));
}

export async function syncEmbeddedBrowserPreviewBounds(
  bounds: BrowserPreviewBounds,
  slot?: string,
): Promise<void> {
  if (!isTauri()) return;

  return tauriInvoke("browser_preview_sync_bounds", { bounds: toWindowRect(bounds), slot });
}

export async function closeEmbeddedBrowserPreview(slot?: string): Promise<void> {
  if (!isTauri()) return;

  return tauriInvoke("browser_preview_close", { slot });
}

/** False while `url` is a local address nothing listens on yet; asked off the main thread. */
/** `refused`: a local port nothing listens on yet. `unknown-host`: a name DNS does not know. */
export type BrowserPreviewReach = "ok" | "refused" | "unknown-host";

export async function browserPreviewReachable(url: string): Promise<BrowserPreviewReach> {
  if (!isTauri()) return "ok";
  return tauriInvoke<BrowserPreviewReach>("browser_preview_reachable", { url });
}

/** Hides a browser without unloading it, so a Lotus popup can draw where it was. False: it has no page. */
export async function setEmbeddedBrowserPreviewVisible(slot: string, visible: boolean): Promise<boolean> {
  if (!isTauri()) return true;

  return tauriInvoke("browser_preview_set_visible", { slot, visible });
}

/** The part of the page to keep, in CSS pixels of the viewport it was measured against. */
/** Whose a browser is (`PageId` in browser_pages.rs). */
export interface BrowserPageId {
  place: "chat" | "code" | "canvas";
  id: string;
  agent: boolean;
  /** Which agent, by its pane (Code). */
  by?: string;
}
/** One browser as Lotus keeps it (`PageView` in browser_pages.rs). */
export interface BrowserPageRecord {
  slot: string;
  page: BrowserPageId | null;
  asked: string | null;
  here: string | null;
  file: string | null;
  title: string | null;
  /** False: closed to save memory. */
  open: boolean;
  /** Grows each time the human saw a page; 0: never. */
  shown: number;
}
/** Every browser of this window. They live on when the UI loads again. */
export async function listBrowserPages(): Promise<BrowserPageRecord[]> {
  if (!isTauri()) return [];
  return tauriInvoke<BrowserPageRecord[]>("browser_preview_pages");
}
/** On screen, or an agent works there: Lotus does not close it to save memory. */
export async function holdBrowserPage(slot: string, on: boolean): Promise<void> {
  if (!isTauri()) return;
  return tauriInvoke("browser_preview_hold", { slot, on });
}
/** Lotus closed a page to save memory; `url` is where it was. */
export async function listenBrowserPageClosed(onClosed: (page: { label: string; url: string | null }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; url: string | null }>("browser-preview-page-closed", (event) => onClosed(event.payload));
}
/** Lotus made a browser itself, for an agent: whose it is. */
export async function listenBrowserPageMade(onMade: (made: { label: string; page: BrowserPageId }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; page: BrowserPageId }>("browser-preview-page-made", (event) => onMade(event.payload));
}

export interface BrowserPreviewCrop {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/** A Preview browser as a PNG data URL: the `crop` of it, or the whole page. macOS only. */
export async function captureEmbeddedBrowserPreview(slot: string, crop?: BrowserPreviewCrop): Promise<string> {
  if (!isTauri()) throw new Error("Capturing the preview needs the desktop app.");

  return tauriInvoke<string>("browser_preview_capture", { slot, crop });
}

export async function reloadEmbeddedBrowserPreview(slot?: string): Promise<void> {
  if (!isTauri()) return;

  return tauriInvoke("browser_preview_reload", { slot });
}

export async function goBackEmbeddedBrowserPreview(slot?: string): Promise<void> {
  if (!isTauri()) {
    window.history.back();
    return;
  }

  return tauriInvoke("browser_preview_go_back", { slot });
}

export async function goForwardEmbeddedBrowserPreview(slot?: string): Promise<void> {
  if (!isTauri()) {
    window.history.forward();
    return;
  }

  return tauriInvoke("browser_preview_go_forward", { slot });
}

/**
 * One command for Design Mode in a page (scripts/browser/design-mode.js `COMMANDS`). `picking`
 * turns picking on or off in Rust, which takes nothing from a page while it is off.
 */
export async function designCommand(slot: string, command: { do: string } & Record<string, unknown>, { picking, focus }: { picking?: boolean; focus?: boolean } = {}): Promise<void> {
  if (!isTauri()) return;

  return tauriInvoke("browser_preview_design", { slot, picking, focus, command });
}

/**
 * The page as data, and pictures of its whole length (`domain/page-proof.ts` reads the bytes).
 * `size`: laid out at this size for the reading, whatever size the browser has now.
 */
export async function readPageProof(slot: string, marks: string[][], picture: boolean, size: { width: number; height: number; zoom: number; check?: boolean; parts?: boolean; clear?: boolean; hover?: boolean } | null = null): Promise<ArrayBuffer> {
  if (!isTauri()) throw new Error("Before / after needs the desktop app.");

  return tauriInvoke<ArrayBuffer>("browser_preview_proof", { slot, marks, picture, size });
}

export interface BrowserDesignMessage {
  label: string;
  /** The page is served from this machine, said by Rust and not by the page. */
  local: boolean;
  payload: unknown;
}

export async function listenBrowserDesign(onMessage: (message: BrowserDesignMessage) => void): Promise<() => void> {
  if (!isTauri()) return () => {};

  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; local: boolean; payload: string }>("browser-preview-design", ({ payload: message }) => {
    try {
      onMessage({ ...message, payload: JSON.parse(message.payload) });
    } catch {
      // Not from our script: a page can call the bridge too.
    }
  });
}

export const BROWSER_PREVIEW_LOAD_EVENT = "browser-preview-load";

/** The label Rust gives a slot's browser ends with this: `…--<slot>`. */
export function browserPreviewSlotSuffix(slot: string): string {
  return `--${slot.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

/** A Preview page started or finished loading; failures never arrive, so a start without a finish is a stall. */
export async function listenBrowserPreviewLoad(
  onLoad: (load: { label: string; phase: "started" | "finished"; url?: string; file?: string | null }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};

  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; phase: "started" | "finished"; url?: string; file?: string | null }>(BROWSER_PREVIEW_LOAD_EVENT, (event) => onLoad(event.payload));
}

// ─── An agent reads this browser (audit step 7, read only) ───────────────────

/** Who may read: the agent of one chat, the agents of one Code workspace, or the one in a Canvas terminal. */
export interface BrowserReader {
  kind: "chat" | "workspace" | "terminal";
  id: string;
}

export interface BrowserReadGrant {
  label: string;
  granteeKind: BrowserReader["kind"];
  granteeId: string;
  /** `scheme://host[:port]`: the grant ends when the browser goes to another one. */
  origin: string;
}

/** Lets `reader` read this browser on the site it shows now; `null` turns reading off. */
export async function setBrowserReadGrant(slot: string, reader: BrowserReader | null): Promise<BrowserReadGrant | null> {
  if (!isTauri()) return null;
  return tauriInvoke<BrowserReadGrant | null>("browser_preview_set_read_grant", {
    slot,
    granteeKind: reader?.kind ?? null,
    granteeId: reader?.id ?? null,
  });
}

export async function getBrowserReadGrant(slot: string): Promise<BrowserReadGrant | null> {
  if (!isTauri()) return null;
  return tauriInvoke<BrowserReadGrant | null>("browser_preview_read_grant", { slot });
}

export const BROWSER_READ_GRANT_EVENT = "browser-preview-read-grant";
export const BROWSER_READING_EVENT = "browser-preview-reading";

export interface BrowserReadGrantChange {
  label: string;
  allowed: boolean;
  /** `other-site`: the browser went to another site, so reading turned off by itself. */
  reason?: string;
  origin?: string | null;
}

export async function listenBrowserReadGrant(onChange: (change: BrowserReadGrantChange) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserReadGrantChange>(BROWSER_READ_GRANT_EVENT, (event) => onChange(event.payload));
}

/** An agent reads a browser now (`active`), or stopped. */
export async function listenBrowserReading(onChange: (reading: { label: string; active: boolean }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; active: boolean }>(BROWSER_READING_EVENT, (event) => onChange(event.payload));
}

// ─── The agent uses this browser (audit step 7b) ─────────────────────────────

/** Tells Lotus which agent(s) this browser sits beside; `null` unbinds it. `aside`: the human looks at another tab. */
export async function bindBrowserAgent(slot: string, reader: BrowserReader | null, name?: string, aside = false, page: BrowserPageId | null = null): Promise<void> {
  if (!isTauri()) return;
  await tauriInvoke("browser_preview_agent_bind", {
    slot,
    granteeKind: reader?.kind ?? null,
    granteeId: reader?.id ?? null,
    name: name ?? null,
    aside, page,
  });
}

export type BrowserAgentMode = "off" | "read" | "act";
export type BrowserAgentSensitive = "password" | "payment" | "file";

/** One question the agent asks in the browser bar. */
export interface BrowserAgentAsk {
  id: string;
  label: string;
  /** `open`: the agent wants to open a site that is not trusted (`lotus_browser_navigate`). */
  kind: "site" | "sensitive" | "open";
  sensitive?: BrowserAgentSensitive;
  /** "read and act on github.com", "type in the “Password” field". */
  what: string;
  why: string;
  site: string | null;
  agent: string;
}

export interface BrowserAgentState {
  mode: BrowserAgentMode;
  trusted: boolean;
  allowedHere: boolean;
  paused: boolean;
  /** `host[:port]` of the page now, as Settings lists sites. */
  site: string | null;
  asks: BrowserAgentAsk[];
}

export async function getBrowserAgentState(slot: string): Promise<BrowserAgentState | null> {
  if (!isTauri()) return null;
  return tauriInvoke<BrowserAgentState>("browser_preview_agent_state", { slot });
}

export async function pauseBrowserAgent(slot: string, paused: boolean): Promise<void> {
  if (!isTauri()) return;
  await tauriInvoke("browser_preview_agent_pause", { slot, paused });
}

/** `here` also answers "Trust site"; the site is added to Settings by the caller. */
export async function answerBrowserAgent(id: string, answer: "deny" | "once" | "here"): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("browser_preview_agent_answer", { id, answer });
}

export const BROWSER_AGENT_ASK_EVENT = "browser-preview-agent-ask";
export const BROWSER_AGENT_ASK_DONE_EVENT = "browser-preview-agent-ask-done";

export async function listenBrowserAgentAsk(onAsk: (ask: BrowserAgentAsk) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserAgentAsk>(BROWSER_AGENT_ASK_EVENT, (event) => onAsk(event.payload));
}

export async function listenBrowserAgentAskDone(onDone: (done: { id: string; label: string }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ id: string; label: string }>(BROWSER_AGENT_ASK_DONE_EVENT, (event) => onDone(event.payload));
}

// ─── The agent moves the browser (mockups/browser-agent-navigate.html) ───────

export const BROWSER_AGENT_OPEN_EVENT = "browser-preview-agent-open";
export const BROWSER_AGENT_NAVIGATE_EVENT = "browser-preview-agent-navigate";
export const BROWSER_AGENT_STATUS_EVENT = "browser-preview-agent-status";

/** An agent wants a browser and none is on screen: the Chat or the Code workspace opens one. */
export interface BrowserAgentOpenRequest {
  chat: string | null;
  workspace: string | null;
  /** The agent's own pane, in Code: its linked Browser pane is the one to use. */
  paneId: string | null;
}

/** What the agent does in a browser now ("opening", "back", "waiting for …"); `active: false` ends it. */
export interface BrowserAgentStatus {
  label: string;
  active: boolean;
  agent?: string;
  color?: string;
  verb?: string;
}

export async function listenBrowserAgentOpen(onOpen: (request: BrowserAgentOpenRequest) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserAgentOpenRequest>(BROWSER_AGENT_OPEN_EVENT, (event) => onOpen(event.payload));
}

export async function listenBrowserAgentNavigate(onNavigate: (go: { label: string; url: string }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; url: string }>(BROWSER_AGENT_NAVIGATE_EVENT, (event) => onNavigate(event.payload));
}

/** Lotus loaded `url` in the browser at `slot` itself, for an agent: that browser is not on screen. */
export async function listenBrowserAgentPage(onPage: (page: { label: string; slot: string; url: string }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string; slot: string; url: string }>("browser-preview-agent-page", (event) => onPage(event.payload));
}

export const BROWSER_AGENT_VIEW_EVENT = "browser-preview-agent-view";

/** An agent's `lotus_browser_viewport`: browser `label` should show `view`; answer `id`. */
export interface BrowserAgentViewRequest {
  label: string;
  id: string;
  view: ViewChange;
}

export async function listenBrowserAgentView(onView: (request: BrowserAgentViewRequest) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserAgentViewRequest>(BROWSER_AGENT_VIEW_EVENT, (event) => onView(event.payload));
}

/** An agent looks at, opens, shows or closes tabs (`lotus_browser_tabs`); answer `id`. */
export interface BrowserAgentTabsRequest {
  id: string;
  chat: string | null;
  workspace: string | null;
  /** Its Canvas terminal. */
  terminal: string | null;
  /** The agent's own pane, in Code. */
  paneId: string | null;
  /** What it calls itself. */
  agent: string;
  /** `own`: the tab its pages open in, made when it has none. `drop`: a new tab that came to nothing. */
  action: "list" | "own" | "new" | "select" | "close" | "drop";
  slots: string[];
  /** `new`: the human sees it at once. */
  show: boolean;
}

export async function listenBrowserAgentTabs(onTabs: (request: BrowserAgentTabsRequest) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserAgentTabsRequest>("browser-preview-agent-tabs", (event) => onTabs(event.payload));
}

/** What the browser shows now, for the agent that asked; `{ error }` when it could not. */
export async function answerBrowserAgentView(id: string, view: Record<string, unknown>): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke("browser_preview_agent_view_done", { id, view });
}

export async function listenBrowserAgentStatus(onStatus: (status: BrowserAgentStatus) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<BrowserAgentStatus>(BROWSER_AGENT_STATUS_EVENT, (event) => onStatus(event.payload));
}
