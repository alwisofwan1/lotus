// "Ask about this page" (#377): the page the Preview shows, and the text selected on it, travel
// with the next message as one line the agent reads and the transcript draws back as chips.

/** The page the Preview shows: its address and its own name. */
export interface ShownPage {
  url: string;
  title: string | null;
  /** The browser it is in, as the agent names it: its own tab is another one. */
  target?: string;
}

/** Per chat: the page whose chip was removed with ×, and the page last sent. */
export interface PageChipState {
  dismissed: string | null;
  sent: string | null;
}

/** The composer's page chip: the shown page, unless removed or already sent; a new page brings it back. */
export function pageChip(shown: ShownPage | null, state: PageChipState): ShownPage | null {
  if (!shown) return null;
  return shown.url === state.dismissed || shown.url === state.sent ? null : shown;
}

const TAG = "<on-page ";
const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, " ");
const unattr = (v: string) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** The message as sent: the page and the selection on one line, then the rest. */
export function withPage(text: string, page: ShownPage | null, selected: string | null): string {
  const parts: string[] = [];
  if (page) parts.push(`url="${attr(page.url)}"`, ...(page.title ? [`title="${attr(page.title)}"`] : []), ...(page.target ? [`target="${attr(page.target)}"`] : []));
  if (selected) parts.push(`selected="${attr(selected)}"`);
  if (parts.length === 0) return text;
  return `${TAG}${parts.join(" ")} />\n\n${text}`.trim();
}

/** A sent message split back into its page line and the rest. */
export function splitPage(text: string): { page: { url: string | null; title: string | null; selected: string | null } | null; text: string } {
  if (!text.startsWith(TAG)) return { page: null, text };
  const end = text.indexOf(" />");
  if (end < 0) return { page: null, text };
  const a = Object.fromEntries(Array.from(text.slice(TAG.length, end).matchAll(/(\w+)="([^"]*)"/g), (m) => [m[1], unattr(m[2])]));
  return { page: { url: a.url ?? null, title: a.title ?? null, selected: a.selected ?? null }, text: text.slice(end + 3).trim() };
}

/**
 * The selection read when the caret comes into the composer: a new one joins the message. The
 * one just sent does not come back, though it is still selected on the page after the send.
 */
export function selectionToAdd(text: string | null, lastSent: string | null): string | null {
  return text && text !== lastSent ? text : null;
}

/** What the agent hears when the human gives its page back. */
export const HANDED_BACK = "I'm done with your page in the Preview. Look at it again, then go on from there.";
