// Preview (#284): the app this chat is building, open beside it. Pure: the address the chat
// already mentions, which browsers stay loaded, and what a pick sends.

import { NOTES_HINT, noteParts, sentNote, type NoteDetails, type SentNote } from "./design-notes";
import type { Attachment } from "./thread-event";
import type { ThreadState } from "./thread-state";

const LOOPBACK = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{2,5})?(?:\/[^\s"'`<>()\]]*)?/g;

/**
 * The newest local address in what the agent ran or said, so Preview opens it without typing.
 * A dev server started in the background prints nothing until later, but the agent names it.
 */
export function detectedServer(state: ThreadState | null): { url: string; command: string | null } | null {
  const turns = state?.turns ?? [];
  for (let t = turns.length - 1; t >= 0; t--) {
    const items = turns[t].items;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i].item;
      const text =
        item.kind === "command" ? `${item.command}\n${item.output ?? ""}` : item.kind === "agentMessage" ? item.text : item.kind === "tool" ? item.output : null;
      const found = text?.match(LOOPBACK)?.at(-1);
      if (found) {
        return {
          url: found.replace("0.0.0.0", "localhost").replace(/[.,;:!?]+$/, ""),
          command: item.kind === "command" ? item.command : null,
        };
      }
    }
  }
  return null;
}

/** A path on this computer, as Finder copies it: `/Users/me/a b.html` or `~/a.html`. */
export function isFilePath(typed: string): boolean {
  return /^(\/(?!\/)|~\/)\S/.test(typed.trim());
}

/** What was typed in the address bar as a URL: a path is a file, a local address http, the rest https. */
export function addressOf(typed: string): string | null {
  const value = typed.trim();
  if (!value) return null;
  if (/^(https?|file):\/\//i.test(value)) return value;
  // `~` stays in the address: Rust knows the home folder.
  if (isFilePath(value)) return `file://${value.startsWith("~") ? "/" : ""}${value.split("/").map(encodeURIComponent).join("/")}`;
  return `${/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/.*)?$/i.test(value) ? "http" : "https"}://${value}`;
}

/**
 * Where "Open in browser" sends the page: a web address as is, a `file://` page as its path, which
 * macOS opens in the default browser (the link opener takes web addresses only).
 */
export function externalTarget(url: string): { kind: "web"; url: string } | { kind: "file"; path: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") return { kind: "file", path: decodeURIComponent(parsed.pathname) };
    return /^https?:$/.test(parsed.protocol) ? { kind: "web", url } : null;
  } catch {
    return null;
  }
}

/** Lotus Browser pages kept alive at once, Chat and Code together (#366); one more closes the one seen longest ago. */
export const LIVE_PAGES = 5;

/**
 * `id` seen now: it moves to the end, and the oldest past the cap are returned to close. A `shown`
 * page is on screen and is skipped, so with every page on screen the list may stay over the cap.
 */
export function touchBrowser(loaded: readonly string[], id: string, shown: ReadonlySet<string> = new Set(), cap = LIVE_PAGES): { loaded: string[]; evicted: string[] } {
  const next = [...loaded.filter((x) => x !== id), id];
  const evicted: string[] = [];
  for (const x of next) {
    if (next.length - evicted.length <= cap) break;
    if (x !== id && !shown.has(x)) evicted.push(x);
  }
  return { loaded: next.filter((x) => !evicted.includes(x)), evicted };
}

/** What the page's pick overlay reports for one element. */
export interface PickPayload {
  id?: string;
  url?: string;
  selector?: string;
  label?: string;
  text?: string;
  summary?: string[];
  visualAttachments?: { name: string; content?: string }[];
  boundingBox?: { x: number; y: number; width: number; height: number };
  viewport?: { width: number; height: number; scrollX: number; scrollY: number };
  computedStyles?: Record<string, string>;
  outerHTML?: string;
  reactComponent?: string;
}

/** An element picked on the page, waiting in the composer until it is sent. */
export interface Pick {
  id: string;
  url: string;
  selector: string;
  /** The element's tag: "img", "button". */
  tag: string;
  /** What a person reads on it, if anything. */
  text: string | null;
  /** A screenshot of the element, or the pictures inside it when one could not be taken; data URLs. */
  images: { name: string; content: string }[];
  box: { x: number; y: number; width: number; height: number } | null;
  /** Design details (Orca's Design Mode): the React component, the styles that decide how it looks
   *  ("color: …; font-size: …"), and a short piece of its HTML. Absent on an older overlay. */
  component?: string | null;
  styles?: string | null;
  html?: string | null;
  /** The images, saved for the thread so they go as pictures. */
  attachments: Attachment[];
  /** Design Mode: what the human wrote and tried on it. Absent for a Canvas pick. */
  note?: NoteDetails;
}

/** The Canvas overlay's report as a pick; null without a page to point at. */
export function pickFrom(payload: PickPayload): Omit<Pick, "attachments"> | null {
  const url = payload.url?.trim();
  if (!url) return null;
  const tag = /^element: ([\w-]+)/.exec(payload.summary?.[0] ?? "")?.[1] ?? /^[\w-]+/.exec(payload.label?.trim() ?? "")?.[0] ?? "element";
  return {
    id: payload.id?.trim() || crypto.randomUUID(),
    url,
    selector: payload.selector?.trim() || "body",
    tag: tag.toLowerCase(),
    text: payload.text?.replace(/\s+/g, " ").trim().slice(0, 120) || null,
    images: (payload.visualAttachments ?? []).flatMap((a) => (a?.content?.startsWith("data:image/") ? [{ name: a.name, content: a.content }] : [])).slice(0, 2),
    box: payload.boundingBox ?? null,
    component: payload.reactComponent?.trim() || null,
    styles: Object.entries(payload.computedStyles ?? {}).map(([k, v]) => `${k}: ${v}`).join("; ") || null,
    html: payload.outerHTML?.trim() || null,
  };
}

/** The design details of a pick as `<pick />` attributes; Chat, Code and Canvas send the same. */
export function pickDetails(pick: Pick | Omit<Pick, "attachments">): string[] {
  const parts: string[] = [];
  if (pick.component) parts.push(`component="${attr(pick.component)}"`);
  if (pick.styles) parts.push(`styles="${attr(pick.styles)}"`);
  if (pick.html) parts.push(`html="${attr(pick.html)}"`);
  return parts;
}

/** The pick's page path, for the chip: "localhost:3000/login". */
export function pickPlace(pick: { url: string }): string {
  try {
    const url = new URL(pick.url);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return pick.url;
  }
}

/** A pick as it travels in a sent message, read back to draw it as a chip. */
export interface SentPick {
  url: string;
  selector: string;
  tag: string;
  text: string | null;
  /** A Design Mode note: its number and what it asks. */
  note?: SentNote;
}

const OPEN = "<picked-elements>";
const CLOSE = "</picked-elements>";
const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/\n/g, " ");
const unattr = (v: string) => v.replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/**
 * The message with what was picked ahead of it: one line per element, so the agent knows which
 * element "it" is without a page of noise, and the timeline can draw each line back as a chip.
 */
export function withPicks(text: string, picks: readonly Pick[]): string {
  if (picks.length === 0) return text;
  const lines = picks.map((p, i) => {
    const parts = [`page="${attr(p.url)}"`, `selector="${attr(p.selector)}"`, `element="${attr(p.tag)}"`];
    if (p.text) parts.push(`text="${attr(p.text)}"`);
    parts.push(...noteParts(p, i + 1).map(([name, value]) => `${name}="${attr(value)}"`));
    parts.push(...pickDetails(p));
    if (p.box) parts.push(`box="${p.box.x},${p.box.y} ${p.box.width}x${p.box.height}"`);
    if (p.attachments.length > 0) parts.push(`pictures="${p.attachments.length} attached"`);
    return `<pick ${parts.join(" ")} />`;
  });
  if (picks.some((p) => p.note)) lines.unshift(NOTES_HINT);
  return `${OPEN}\n${lines.join("\n")}\n${CLOSE}\n\n${text}`.trim();
}

/** A sent message split back into its picks and what the person wrote. */
export function splitPicks(text: string): { picks: SentPick[]; text: string } {
  if (!text.startsWith(OPEN)) return { picks: [], text };
  const end = text.indexOf(CLOSE);
  if (end < 0) return { picks: [], text };
  const picks = text
    .slice(OPEN.length, end)
    .split("\n")
    .flatMap((line) => {
      const a = Object.fromEntries(Array.from(line.matchAll(/(\w+)="([^"]*)"/g), (m) => [m[1], unattr(m[2])]));
      const note = sentNote(a);
      return a.page && a.selector ? [{ url: a.page, selector: a.selector, tag: a.element ?? "element", text: a.text ?? null, ...(note ? { note } : {}) }] : [];
    });
  return { picks, text: text.slice(end + CLOSE.length).trim() };
}

/** The same page for Home: scheme, host and path, without a trailing slash, query or hash. */
function pageKey(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Whether the page has left its browser's home, so the bar offers the way back (#372). */
export function awayFromHome(here: string | null, home: string | null): boolean {
  if (!here || !home) return false;
  const a = pageKey(here);
  const b = pageKey(home);
  return a !== null && b !== null && a !== b;
}

/**
 * The address as the bar shows it beside the page's name: no scheme, no `www.`, no trailing
 * slash (`localhost:3000/settings`). A file shows its path, under `root` when inside it.
 */
export function addressHint(url: string, root?: string): string {
  if (/^file:\/\//i.test(url)) {
    let path = url.slice(7);
    try {
      path = decodeURI(path);
    } catch {
      // shown as written
    }
    const base = root?.replace(/\/+$/, "");
    return base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
  }
  try {
    const at = new URL(url);
    const path = at.pathname === "/" ? "" : at.pathname.replace(/\/+$/, "");
    return `${at.host.replace(/^www\./, "")}${path}${at.search}`;
  } catch {
    return url;
  }
}
