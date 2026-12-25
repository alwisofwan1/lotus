import { subscribeAgentStopped, type AgentStoppedSubscriber } from "./agent-stopped-event";

/**
 * Which conversation each canvas agent is in now.
 *
 * A node keeps the id its CLI resumes with, but `/clear` and `/resume` move the CLI to another
 * conversation without telling the node. The Stop hook names the conversation at every turn end, and
 * Rust has already dropped the ones of a nested `claude -p` (`hook_belongs_to_pane`), so it is the
 * exact answer. A turn can also end while its project is not on screen: that move waits here, in
 * storage so it outlives the app, until the node is mounted again.
 */
export interface ConversationFollow {
  /** Hear where `paneId`'s agent is at each turn end, starting with a move that happened meanwhile. */
  follow(paneId: string, onConversation: (conversationId: string) => void): () => void;
}

const WAITING_KEY = "lotus.canvas.conversation-moves.v1";

type WaitingStorage = Pick<Storage, "getItem" | "setItem">;

export function createConversationFollow(
  subscribe: AgentStoppedSubscriber = subscribeAgentStopped,
  storage: () => WaitingStorage | null = () => (typeof window === "undefined" ? null : window.localStorage),
): ConversationFollow {
  const listeners = new Map<string, (conversationId: string) => void>();
  let started = false;

  const read = (): Record<string, string> => {
    try {
      const saved: unknown = JSON.parse(storage()?.getItem(WAITING_KEY) ?? "{}");
      return saved && typeof saved === "object" ? (saved as Record<string, string>) : {};
    } catch {
      return {};
    }
  };
  const write = (waiting: Record<string, string>) => {
    try {
      storage()?.setItem(WAITING_KEY, JSON.stringify(waiting));
    } catch {
      // Full or blocked storage: the next turn end on screen says it again.
    }
  };

  // Listens for the life of the app: a node that is not mounted cannot listen for itself.
  const start = () => {
    if (started) return;
    started = true;
    subscribe((paneId, conversationId) => {
      if (!conversationId || !paneId.startsWith("canvas:")) return;
      const listener = listeners.get(paneId);
      if (listener) listener(conversationId);
      else write({ ...read(), [paneId]: conversationId });
    });
  };

  return {
    follow(paneId, onConversation) {
      start();
      listeners.set(paneId, onConversation);
      const { [paneId]: moved, ...rest } = read();
      if (moved) {
        write(rest);
        onConversation(moved);
      }
      return () => {
        // A remount registers before the old cleanup runs: only our own entry goes.
        if (listeners.get(paneId) === onConversation) listeners.delete(paneId);
      };
    },
  };
}

export const conversationFollow = createConversationFollow();
