import { ApiError } from "../../core/api-error.js";
import type { ApiClient } from "../../core/api-client.js";
import type { StreamHub } from "./stream-hub.js";
import type { SessionHistoryDiagnostics } from "./session-history-diagnostics.js";

/** Read interval; with MAX_BYTES it sets the rate above which output is lost (Fase 2). */
export const POLL_MS = 250;

/**
 * How often a pane is read while somebody is typing into it.
 * This is the echo, so it is the felt latency of a keystroke: a terminal draws nothing until
 * the bytes come back, and the quiet rate made typing feel stuck.
 */
const TYPING_POLL_MS = 70;

/**
 * How long a pane stays quick after the last key. Long enough to cover the gap between
 * words, short enough that a pane left open does not poll a desktop forever.
 */
const TYPING_WINDOW_MS = 3_000;

/** How soon after an input the echo is read: the PTY needs a moment to answer, the next beat is up to 70ms away. */
const ECHO_READ_MS = 12;

/** One ring's worth, so a full interval can be drained in one read. Measured: 256KB/250ms
 *  clears the ~794KB/s this PTY path sustains; 64KB/400ms lost 25% of it (`issues/01`). */
export const MAX_BYTES = 256 * 1024;

/** What a client joining a pane is sent: the old ring's size, not a durable log's whole session. */
export const JOIN_BYTES = 64 * 1024;

/** A full clear: a TUI repaints its whole screen after it, so the frame that follows is whole. */
const CLEAR = "\x1b[2J";

type Chunk = { text: string; offset: number; totalBytes: number };

const PRIVATE_MODE = /\x1b\[\?([\d;]+)([hl])/g;

/** The private modes [text] leaves set, as one `CSI ? n h|l` each, in first-seen order. */
function modesIn(text: string): string {
  const last = new Map<string, string>();
  for (const [, params = "", end = ""] of text.matchAll(PRIVATE_MODE)) {
    for (const mode of params.split(";")) if (mode !== "") last.set(mode, end);
  }
  return [...last].map(([mode, end]) => `\x1b[?${mode}${end}`).join("");
}

/** [chunk] from character [at] on, with its offset moved by the bytes dropped. */
function from(chunk: Chunk, at: number): Chunk {
  return { ...chunk, text: chunk.text.slice(at), offset: chunk.offset + Buffer.byteLength(chunk.text.slice(0, at), "utf8") };
}

export interface OutputTailDeps {
  api: ApiClient;
  hub: StreamHub;
  /** Panes any connection is currently tailing. */
  subscribedPanes: () => string[];
  pollMs?: number;
  onError?: (paneId: string, error: unknown) => void;
  /** Fase 0 measurement (plans/session-history-hardening/issues/01); absent disables it. */
  diagnostics?: SessionHistoryDiagnostics;
}

/**
 * Turns PTY output into `cell.output` frames.
 * Polls by absolute offset, not a stream: `/api/fleet/scrollback` says where the text
 * starts, so a ring buffer that moved on is reported as `cell.truncated`, not silently skipped.
 */
export class OutputTail {
  constructor(private readonly deps: OutputTailDeps) {}

  private timer: ReturnType<typeof setInterval> | null = null;

  /** Last offset published per pane, so a poll only asks for what is new. */
  private readonly offsets = new Map<string, number>();

  /** Until when a pane is worth reading quickly — set by a write, not by a guess. */
  private readonly quickUntil = new Map<string, number>();

  /** 404 here means the host has no scrollback route at all, not that the pane is gone —
   *  one fact, stated once, instead of 240 lines a minute of it (Fase 4). */
  private readonly unsupported = new Set<string>();

  /** The interval currently scheduled, so a re-schedule only happens when it changes. */
  private rate = 0;

  private polling = false;
  private echoRead: ReturnType<typeof setTimeout> | null = null;
  /** A read was asked for while one was running: run once more when it ends, or the echo waits a beat. */
  private again = false;

  start(): void {
    if (this.timer !== null) return;
    this.deps.diagnostics?.start();
    this.schedule(this.slowRate);
  }

  /**
   * Says a pane just received input, so the tail reads quickly for a moment. Called by the
   * write route: output cannot tell "somebody typed" from a pane printing. It changes the
   * interval, never what a `tick` does ("read every pane somebody is watching").
   */
  quicken(paneId: string): void {
    this.quickUntil.set(paneId, Date.now() + TYPING_WINDOW_MS);
    if (this.timer === null) return;
    this.schedule(this.fastRate);
    this.echoRead ??= setTimeout(() => {
      this.echoRead = null;
      void this.tick(true);
    }, ECHO_READ_MS);
  }

  private get slowRate(): number {
    return this.deps.pollMs ?? POLL_MS;
  }

  /** Never slower than the configured rate — a test that asks for 10ms means 10ms. */
  private get fastRate(): number {
    return Math.min(this.slowRate, TYPING_POLL_MS);
  }

  private schedule(ms: number): void {
    if (this.rate === ms && this.timer !== null) return;
    if (this.timer !== null) clearInterval(this.timer);
    this.rate = ms;
    this.timer = setInterval(() => void this.tick(), ms);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.echoRead !== null) clearTimeout(this.echoRead);
    this.timer = null;
    this.echoRead = null;
    this.rate = 0;
    // Fire-and-forget: `stop()` stays synchronous for existing callers, and a final
    // flush failing is already handled inside `SessionHistoryDiagnostics` itself.
    void this.deps.diagnostics?.stop();
  }

  /**
   * Serves an explicit `resume { paneId, fromByte }`. The answer may say "that far back is
   * gone": a returned offset ahead of the requested one.
   */
  async resume(paneId: string, fromByte: number): Promise<void> {
    await this.read(paneId, fromByte, { announceGap: true });
  }

  /** One poll across every pane somebody is watching. */
  private async tick(echo = false): Promise<void> {
    // A slow host must not queue overlapping polls; a skipped tick costs one interval
    // of latency, while overlapping ones would reorder chunks.
    if (this.polling) {
      if (echo) this.again = true;
      return;
    }
    this.polling = true;
    try {
      const panes = new Set(this.deps.subscribedPanes());
      // The rate actually scheduled right now, not a guess: answers Fase 0's question
      // of how often the typing window is the binding constraint vs. the quiet rate.
      const rate: "fast" | "slow" = this.rate === this.fastRate ? "fast" : "slow";
      for (const paneId of panes) {
        this.deps.diagnostics?.record("poll.tick", 1, { paneId, rate });
        const known = this.offsets.get(paneId);
        await this.read(paneId, known ?? 0, { announceGap: false, join: known === undefined });
      }
      // Back to the quiet rate once nobody is typing, so a pane left open does not poll
      // a desktop fourteen times a second forever.
      const now = Date.now();
      const typing = [...panes].some((pane) => (this.quickUntil.get(pane) ?? 0) > now);
      if (!typing && this.timer !== null) this.schedule(this.slowRate);
      // Forget panes nobody watches, so a long session does not accumulate offsets
      // for cells that are gone.
      for (const paneId of [...this.offsets.keys()]) {
        if (!panes.has(paneId)) {
          this.offsets.delete(paneId);
          this.quickUntil.delete(paneId);
          this.unsupported.delete(paneId);
        }
      }
    } finally {
      this.polling = false;
    }
    if (this.again) {
      this.again = false;
      await this.tick();
    }
  }

  private async read(
    paneId: string,
    fromByte: number,
    opts: { announceGap: boolean; join?: boolean },
  ): Promise<void> {
    let chunk: Chunk;
    try {
      chunk = await this.deps.api.readScrollback({ paneId, fromByte, maxBytes: MAX_BYTES });
      if (opts.join) {
        chunk = await this.joinWindow(paneId, chunk);
        // A resume placed this pane while the join was reading; the client already has its screen.
        if (this.offsets.has(paneId)) return;
      }
    } catch (error) {
      // A pane that vanished mid-poll is normal (the cell closed); reporting it as a
      // stream failure would make a routine event look like a fault.
      const missingRoute = error instanceof ApiError && error.status === 404;
      if (!missingRoute || !this.unsupported.has(paneId)) {
        if (missingRoute) this.unsupported.add(paneId);
        this.deps.onError?.(paneId, error);
      }
      this.deps.diagnostics?.record("read.failed", 1, { paneId });
      return;
    }

    // The buffer moved past what was asked for. Say so before the text, so a client
    // never renders a jump as continuous output (R-4).
    if (chunk.offset > fromByte && (opts.announceGap || this.offsets.has(paneId))) {
      this.deps.hub.publishTruncated(paneId, fromByte, chunk.offset);
      this.deps.diagnostics?.record("cell.truncated", chunk.offset - fromByte, { paneId });
    }

    if (chunk.text.length === 0) {
      // Still record where we stand: a first read of a quiet pane establishes the
      // offset, otherwise the next poll would re-announce the whole buffer.
      this.offsets.set(paneId, Math.max(fromByte, chunk.offset));
      return;
    }

    // A host that answers again has been upgraded or the route came back; forget the
    // fault so a later one is reported rather than silently suppressed.
    this.unsupported.delete(paneId);
    const bytes = Buffer.byteLength(chunk.text, "utf8");
    this.deps.diagnostics?.record("bytes.served", bytes, { paneId });
    const end = chunk.offset + bytes;
    this.offsets.set(paneId, end);
    this.deps.hub.publishOutput(paneId, chunk.text, end);
  }

  /** A joining client gets the last [JOIN_BYTES], from the last full clear in them when there is one. */
  private async joinWindow(paneId: string, first: Chunk): Promise<Chunk> {
    let chunk = first;
    let skipped = "";
    if (first.totalBytes - first.offset > JOIN_BYTES) {
      // The session's start is where `?1049h` and paste mode live; the middle is not read.
      skipped = first.text;
      chunk = await this.deps.api.readScrollback({ paneId, fromByte: first.totalBytes - JOIN_BYTES, maxBytes: MAX_BYTES });
      const line = chunk.text.indexOf("\n");
      if (line >= 0) {
        skipped += chunk.text.slice(0, line + 1);
        chunk = from(chunk, line + 1);
      }
    }
    const clear = chunk.text.lastIndexOf(CLEAR);
    if (clear > 0) {
      skipped += chunk.text.slice(0, clear);
      chunk = from(chunk, clear);
    }
    // Mouse reporting and bracketed paste are switched on before the clear; cut, the phone never learns.
    const modes = modesIn(skipped);
    return modes === "" ? chunk : { ...chunk, text: modes + chunk.text, offset: chunk.offset - Buffer.byteLength(modes, "utf8") };
  }
}
