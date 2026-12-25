// Whose a browser page is. A slot's name is only a name: it is made here, and whoever made it says
// whose it is. Nothing reads that back out of the name (a pane may be called `my-agent`).
// Rust keeps the same record (browser_pages.rs) and gives it back when the UI starts again.

export interface PageId {
  place: "chat" | "code";
  /** The chat, or the Code pane. */
  id: string;
  /** The agent's own page, not one of the human's. */
  agent: boolean;
  /** Which agent, by its pane: a Code workspace has more than one. A chat has only its own. */
  by?: string;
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
/** The human's own pages in a Code Browser pane: the first one has the pane's name. */
export const codeSlot = (pane: string, n = 1): string => knowSlot(n === 1 ? `code-${pane}` : `code-${pane}-t${n}`, { place: "code", id: pane, agent: false });
/** The page of the agent in pane `by`, in the Browser pane `pane`. */
export const codeAgentSlot = (pane: string, by: string): string => knowSlot(`code-${pane}-agent-${by}`, { place: "code", id: pane, agent: true, by });

export const isAgentSlot = (slot: string): boolean => pageIdOf(slot)?.agent ?? false;
export const isCodeSlot = (slot: string): boolean => pageIdOf(slot)?.place === "code";
/** The chat a page is of; a Code pane's slot stays as it is. */
export function chatOfSlot(slot: string): string {
  const page = pageIdOf(slot);
  return page?.place === "chat" ? page.id : slot;
}

// ── One browser's tabs ─────────────────────────────────────────────────────
// A browser (a chat's, or a Code pane's) goes by the slot of its first tab.

export function browserOfSlot(slot: string): string {
  const page = pageIdOf(slot);
  if (!page) return slot;
  return page.place === "chat" ? page.id : codeSlot(page.id);
}
const codePane = (browser: string): string | null => {
  const page = pageIdOf(browser);
  return page?.place === "code" ? page.id : null;
};
/** The human's tab number `n` in `browser`. */
export function tabSlot(browser: string, n = 1): string {
  const pane = codePane(browser);
  return pane === null ? chatSlot(browser, n) : codeSlot(pane, n);
}
/** The own tab of an agent in `browser`; `by` is its pane in Code. */
export function agentTabSlot(browser: string, by?: string | null): string {
  const pane = codePane(browser);
  return pane === null ? agentSlot(browser) : codeAgentSlot(pane, by ?? "agent");
}
