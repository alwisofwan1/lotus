// Whose a browser page is. A slot's name is only a name: it is made here, and whoever made it says
// whose it is. Nothing reads that back out of the name (a pane may be called `my-agent`).
// Rust keeps the same record (browser_pages.rs) and gives it back when the UI starts again.

export interface PageId {
  place: "chat" | "code";
  /** The chat, or the Code pane. */
  id: string;
  /** The agent's own page, not one of the human's. */
  agent: boolean;
}

const known = new Map<string, PageId>();
/** A slot as its browser's label spells it, `…--<slot>`. */
export const slotKey = (slot: string): string => slot.replace(/[^A-Za-z0-9_-]/g, "-");

export function knowSlot(slot: string, page: PageId): string {
  if (!known.has(slotKey(slot))) known.set(slotKey(slot), page);
  return slot;
}
export const pageIdOf = (slot: string): PageId | null => known.get(slotKey(slot)) ?? null;

/** The human's own pages in a chat: the first one has the chat's name. */
export const chatSlot = (chat: string, n = 1): string => knowSlot(n === 1 ? chat : `${chat}-t${n}`, { place: "chat", id: chat, agent: false });
/** The agent's own page in a chat. */
export const agentSlot = (chat: string): string => knowSlot(`${chat}-agent`, { place: "chat", id: chat, agent: true });
/** The page of a Code Browser pane: one per pane, pane ids are unique. */
export const codeSlot = (pane: string): string => knowSlot(`code-${pane}`, { place: "code", id: pane, agent: false });

export const isAgentSlot = (slot: string): boolean => pageIdOf(slot)?.agent ?? false;
export const isCodeSlot = (slot: string): boolean => pageIdOf(slot)?.place === "code";
/** The chat a page is of; a Code pane's slot stays as it is. */
export function chatOfSlot(slot: string): string {
  const page = pageIdOf(slot);
  return page?.place === "chat" ? page.id : slot;
}
