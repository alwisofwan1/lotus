import type { PromptAttachment } from "../../../types/provider-bridge.js";

export interface QueuedPrompt {
  text: string;
  attachments: readonly PromptAttachment[];
  note?: string;
}

/** One turn at a time: a message sent while a turn runs waits for it to end (#415). */
export class TurnQueue {
  private running = false;
  private readonly held: QueuedPrompt[] = [];

  constructor(private readonly send: (prompt: QueuedPrompt) => void) {}

  get waiting(): number {
    return this.held.length;
  }

  offer(prompt: QueuedPrompt): void {
    if (this.running) {
      this.held.push(prompt);
      return;
    }
    this.running = true;
    this.send(prompt);
  }

  turnEnded(): void {
    const next = this.held.shift();
    if (next === undefined) {
      this.running = false;
      return;
    }
    this.send(next);
  }
}
