import type { CanvasSessionRecord } from "./session-record";
import type { CanvasSessionStore } from "./session-store";
import { titleIsAssistantChatter } from "@/modules/codespace/services/pane-title/pane-title-normalizer";

/**
 * The title of a saved conversation: its first ask, then a model's, or a person's.
 *
 * The ask comes from the PTY write stream (`pane-ask-buffer.ts`), the one place that typing, paste,
 * the submit queue and MCP dispatch all go through.
 */

/** How much of an ask becomes the title. Long enough to be specific, short enough for one line. */
export const SESSION_TITLE_MAX = 64;

/**
 * Terminal escape residue that reached the ask buffer, not something anyone typed.
 *
 * The parser's job is to keep this out (`pane-ask-buffer.ts` — SGR mouse reports leaked through a
 * too-narrow CSI parameter class until 2026-09-14). This is the second line of defence, and it
 * earns its place: a title is written ONCE and then sticks, so a single bad ask leaves a row
 * permanently named `<0;50;20M<0;50;20m…`. Recognising that shape means such a row heals itself on
 * the next real ask instead of needing to be deleted.
 *
 * Deliberately narrow: only strings made up ENTIRELY of the bytes a mouse report can contain. Real
 * prose fails this test on its first ordinary letter.
 */
const ESCAPE_RESIDUE_RE = /^[\d\s;:<=>?Mm[\]~$-]+$/;

export function looksLikeEscapeResidue(text: string): boolean {
  // The ellipsis this module adds when it truncates is not part of the residue, and leaving it on
  // is why a row titled `<0;50;20M<0;50;20m<0;4…` failed this test and stayed stuck through several
  // real asks: the stored title is the TRUNCATED form, so that is the form that must be recognised.
  const trimmed = text.trim().replace(/…+$/, "").trim();
  // A short numeric ask ("2", "y") is a real answer; residue is long and repetitive.
  return trimmed.length >= 6 && ESCAPE_RESIDUE_RE.test(trimmed);
}

/** The auto-titles created before an ask existed — replaceable the moment a real one arrives. */
export function isPlaceholderTitle(title: string): boolean {
  const trimmed = title.trim();
  return (
    trimmed === "" ||
    // "Sesi baru" is the pre-2026-11-13 Indonesian form; stored rows still carry it.
    trimmed === "Sesi baru" ||
    trimmed.endsWith("· sesi baru") ||
    trimmed === "New conversation" ||
    trimmed.endsWith("· new conversation") ||
    looksLikeEscapeResidue(trimmed)
  );
}

/** One line, no runs of whitespace — a pasted block must not become a title with newlines in it. */
function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  // Cut at a word boundary when one is near the limit, so a title does not end mid-word.
  const hard = text.slice(0, max);
  const space = hard.lastIndexOf(" ");
  return `${(space > max * 0.6 ? hard.slice(0, space) : hard).trimEnd()}…`;
}

/**
 * The title an ask gives a conversation.
 *
 * A slash command keeps its slash: `/review` is exactly how the operator will remember that thread,
 * and rewriting it into prose would be inventing a summary we do not have.
 */
export function titleFromAsk(ask: string): string {
  return truncate(flatten(ask), SESSION_TITLE_MAX);
}

/**
 * Name a conversation after its first ask. Returns the same object when nothing was written: the
 * title is a person's or already real, or the ask is not something a person typed.
 */
export async function nameSessionFromAsk(
  store: CanvasSessionStore,
  session: CanvasSessionRecord,
  ask: string,
): Promise<CanvasSessionRecord> {
  const prompt = flatten(ask);
  if (!prompt || looksLikeEscapeResidue(prompt)) return session;
  if (session.titleSource === "manual" || !isPlaceholderTitle(session.title)) return session;
  // `prompt` until the first reply settles; then a model refines it (`refineSessionTitle`).
  const next: CanvasSessionRecord = { ...session, title: titleFromAsk(prompt), titleSource: "prompt" };
  await store.upsert(next);
  return next;
}

/** Give a conversation the title a person typed; nothing overwrites it later. */
export async function renameSession(store: CanvasSessionStore, session: CanvasSessionRecord, title: string): Promise<void> {
  const trimmed = title.trim();
  if (trimmed && trimmed !== session.title) await store.upsert({ ...session, title: trimmed, titleSource: "manual" });
}

/**
 * Replace a session's title with a model's, unless a person renamed it meanwhile.
 *
 * `generate` is the slow part (a CLI one-shot), so the row is re-read after it: a rename made while
 * the model answered wins. Returns the written row, or null when nothing was written. Throws only
 * when `generate` does, so "Regenerate" can tell its caller the click did nothing.
 */
export async function refineSessionTitle(
  store: CanvasSessionStore,
  session: CanvasSessionRecord,
  generate: () => Promise<string>,
): Promise<CanvasSessionRecord | null> {
  const title = (await generate()).trim();
  if (!title || titleIsAssistantChatter(title)) return null;
  const latest = (await store.list(session.projectId)).find((s) => s.id === session.id);
  if (!latest || latest.titleSource === "manual") return null;
  const next: CanvasSessionRecord = { ...latest, title, titleSource: "auto" };
  await store.upsert(next);
  return next;
}
