/** A LotusBot approval card waiting in a desktop Chat (#392), as `GET /api/chat/gates` lists it. */
export interface ChatGate {
  id: string;
  threadId: string;
  /** The chat's agent name or title. */
  chat: string;
  /** Epoch ms when the card was asked. */
  at: number;
  tool: string;
  title: string;
  target: string;
  reason: string | null;
  /** LotusBot's own card: its Soul avatar, an emoji or its name's initial (#383). Null or absent for other chats. */
  avatar?: string | null;
}
