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
