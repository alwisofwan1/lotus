import {
  attachmentForReading, createChatThread, deleteChatThread, interruptChatTurn, renameChatThread, resolveChatInteraction, savePastedAttachment, sendChatMessage, setChatModel, setChatStrictPermissions,
} from "@/modules/chat/runtime/chat-runtime-client";
import type { Attachment } from "@/modules/chat/domain/thread-event";
import { getHomedir } from "@/lib/tauri-api";
import { boardAgentStore, type BoardAgentRunner } from "./board-agent-store";

/**
 * The Board agent's talk with the Chat runtime. Each Board has its own Chat thread per agent. The thread is strict,
 * like Live Voice's brain: it loads no user or project settings and the Chat rail does not list it.
 */

const starting = new Map<string, Promise<string>>();

/** The Board's thread for this agent, on the model picked for it; made on first use. `cwd` null (a project on another machine) runs in the home folder. */
export async function boardThread(boardId: string, runner: BoardAgentRunner, cwd: string | null): Promise<string> {
  const { threads, models, applied } = boardAgentStore.get(boardId);
  const kept = threads[runner];
  const pick = models?.[runner];
  if (kept) {
    const on = applied?.[runner];
    if (pick && (pick.model !== on?.model || pick.effort !== on.effort)) {
      await setChatModel(kept, pick.model, pick.label, pick.effort ?? undefined);
      boardAgentStore.update(boardId, (c) => ({ ...c, applied: { ...c.applied, [runner]: pick } }));
    }
    return kept;
  }
  const key = `${boardId}:${runner}`;
  const running = starting.get(key);
  if (running) return running;
  const start = (async () => {
    // Codex may write inside its folder in the default mode, so it gets the read-only one. Claude asks first, and is told no.
    const thread = await createChatThread({ cwd: cwd ?? (await getHomedir()), runner, permissionMode: runner === "codex" ? "plan" : "default", model: pick?.model, effort: pick?.effort });
    await setChatStrictPermissions(thread.id);
    // A name of its own, so no title is written for a chat nobody sees listed.
    await renameChatThread(thread.id, "Board");
    boardAgentStore.update(boardId, (c) => ({ ...c, threads: { ...c.threads, [runner]: thread.id }, applied: { ...c.applied, [runner]: pick } }));
    return thread.id;
  })().finally(() => starting.delete(key));
  starting.set(key, start);
  return start;
}

/** The agent may read a file but run nothing, so Word, Excel and PowerPoint files go as their text. */
export async function sendBoardMessage(threadId: string, text: string, requestId: string, attachments: readonly Attachment[]): Promise<void> {
  const readable = await Promise.all(attachments.map((a) => attachmentForReading(threadId, a)));
  await sendChatMessage(threadId, text, requestId, readable);
}

/** Keeps a page as a file for a coding agent to read. It stays as long as the Board's conversation. */
export async function savePage(threadId: string, title: string, html: string): Promise<string> {
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
  return (await savePastedAttachment(threadId, new File([html], `${name}.html`, { type: "text/html" }))).path;
}

export const stopBoardAgent = interruptChatTurn;

/** Whatever the agent asks leave for, or asks with a form, is answered here: the panel has no such cards. */
export function declineBoardInteraction(threadId: string, interactionId: string, kind: string): Promise<void> {
  const message = kind === "question"
    ? "The user cannot pick options here. Ask one short question as plain text in your reply."
    : "Not available on a Board. Put your drawing in a ```board block in your reply.";
  return resolveChatInteraction(threadId, interactionId, { behavior: "deny", message });
}

/** The Board was deleted for good: its conversation goes too. */
export function forgetBoardConversation(boardId: string): void {
  for (const threadId of boardAgentStore.drop(boardId)) {
    void deleteChatThread(threadId).catch((error: unknown) => console.warn("[board-agent] could not delete a Board's conversation", error));
  }
}
