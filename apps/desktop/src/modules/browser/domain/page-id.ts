// Whose a browser page is. A slot's name is only a name: it is made here, and whoever made it says
// whose it is. Nothing reads that back out of the name (a pane may be called `my-agent`).
// Rust keeps the same record (browser_pages.rs) and gives it back when the UI starts again.

export interface PageId {
  place: "chat" | "code" | "canvas";
  /** The chat, the Code pane, or the Canvas terminal its browser is wired to (with none: its own node). */
  id: string;
  /** The agent's own page, not one of the human's. */
  agent: boolean;
  /** Which agent, by its pane: a Code workspace has more than one. A chat has only its own. */
  by?: string;
}

const known = new Map<string, PageId>();
/** Each browser (tab group) by its name, which stays when its first page moves away. */
const places = new Map<string, PageId>();
/** A slot as its browser's label spells it, `…--<slot>`. */
export const slotKey = (slot: string): string => slot.replace(/[^A-Za-z0-9_-]/g, "-");

export function knowSlot(slot: string, page: PageId): string {
  if (!known.has(slotKey(slot))) known.set(slotKey(slot), page);
  return slot;
}
export const pageIdOf = (slot: string): PageId | null => known.get(slotKey(slot)) ?? null;
/** A page that may have moved: `page` holds now, whatever its name says. */
export const ownSlot = (slot: string, page: PageId): void => void known.set(slotKey(slot), page);

function place(browser: string, page: PageId): PageId {
  if (!places.has(slotKey(browser))) places.set(slotKey(browser), page);
  return page;
}
const chatPage = (chat: string) => place(chat, { place: "chat", id: chat, agent: false });
const codePage = (pane: string) => place(`code-${pane}`, { place: "code", id: pane, agent: false });

const canvasPage = (id: string) => place(`canvas-${id}`, { place: "canvas", id, agent: false });

/** The human's own pages in a chat: the first one has the chat's name. */
export const chatSlot = (chat: string, n = 1): string => knowSlot(n === 1 ? chat : `${chat}-t${n}`, chatPage(chat));
/** The agent's own page in a chat. */
export const agentSlot = (chat: string): string => knowSlot(`${chat}-agent`, { ...chatPage(chat), agent: true });
/** The human's own pages in a Code Browser pane: the first one has the pane's name. */
export const codeSlot = (pane: string, n = 1): string => knowSlot(n === 1 ? `code-${pane}` : `code-${pane}-t${n}`, codePage(pane));
/** The page of the agent in pane `by`, in the Browser pane `pane`. */
export const codeAgentSlot = (pane: string, by: string): string => knowSlot(`code-${pane}-agent-${by}`, { ...codePage(pane), agent: true, by });
/** The human's own pages in the Canvas browser of terminal `id`; the agent there has one page of its own. */
export const canvasSlot = (id: string, n = 1): string => knowSlot(n === 1 ? `canvas-${id}` : `canvas-${id}-t${n}`, canvasPage(id));
export const canvasAgentSlot = (id: string): string => knowSlot(`canvas-${id}-agent`, { ...canvasPage(id), agent: true });

export const isAgentSlot = (slot: string): boolean => pageIdOf(slot)?.agent ?? false;
/** A chat ends its pages when it goes (`pruneChatPages`); the other places close their own. */
export const isChatSlot = (slot: string): boolean => (pageIdOf(slot)?.place ?? "chat") === "chat";
/**
 * The chat a page is of. A page in Code or on a Canvas has a key of its own, also one that came from a chat and
 * still has that chat's name. Rust makes the same key (`chat_of` in browser_pages.rs).
 */
export function chatOfSlot(slot: string): string {
  const page = pageIdOf(slot);
  if (!page) return slot;
  return page.place === "chat" ? page.id : `${slot}-in-code`;
}

// ── One browser's tabs ─────────────────────────────────────────────────────
// A browser (a chat's, a Code pane's, a Canvas terminal's) goes by the slot its first tab has when it is new. A page may
// move to another browser and keeps its slot, so never read whose a slot is from a browser's name.

export const browserPage = (browser: string): PageId | null => places.get(slotKey(browser)) ?? null;
/** The browser of chat, Code pane or Canvas terminal `id`. */
export function browserAt({ place: where, id }: Pick<PageId, "place" | "id">): string {
  if (where === "code") return `code-${codePage(id).id}`;
  if (where === "canvas") return `canvas-${canvasPage(id).id}`;
  return chatPage(id).id;
}

export function browserOfSlot(slot: string): string {
  const page = pageIdOf(slot);
  return page ? browserAt(page) : slot;
}
/** The human's tab number `n` in `browser`. That page may be in another browser now. */
export function tabSlot(browser: string, n = 1): string {
  const page = browserPage(browser);
  if (page?.place === "code") return codeSlot(page.id, n);
  if (page?.place === "canvas") return canvasSlot(page.id, n);
  return chatSlot(browser, n);
}
/** The own tab of an agent in `browser`; `by` is its pane in Code. */
export function agentTabSlot(browser: string, by?: string | null): string {
  const page = browserPage(browser);
  if (page?.place === "code") return codeAgentSlot(page.id, by ?? "agent");
  if (page?.place === "canvas") return canvasAgentSlot(page.id);
  return agentSlot(browser);
}
