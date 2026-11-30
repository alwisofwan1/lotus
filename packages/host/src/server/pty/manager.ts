import { randomUUID } from "node:crypto";
import { PtySession, type PtyBackend, type PtySpawnFn } from "./session.js";
import { SessionNotAdoptableError, SessionNotFoundError } from "./errors.js";
import type { PtySessionMetadata, PtySessionState } from "./types.js";
import { SizeLease, type Size } from "./size-lease.js";
import type { CreateSessionRequest } from "../../types/index.js";

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const MAX_FAILED_AGENTS = 20;
const FAILED_TAIL_BYTES = 16 * 1024;

type SizeEntry = { lease: SizeLease; timer: ReturnType<typeof setTimeout> | undefined };

type ReadableSession = Pick<PtySession, "getBufferTail" | "readScrollback" | "bytesSeen">;

export class PtyManager {
  private readonly failed = new Map<string, { state: PtySessionState; output: ReadableSession }>();
  private readonly sessions = new Map<string, PtySession>();
  private readonly sizes = new Map<string, SizeEntry>();
  private nextSizeToken = 1;

  /**
   * spawnFn is injected — callers load node-pty before constructing PtyManager.
   * attachFn is present only on hosts whose sessions outlive them (lotus-sessiond); without it
   * `adopt` has nothing to adopt.
   */
  constructor(
    private readonly spawnFn: PtySpawnFn,
    private readonly attachFn?: (sessionId: string) => PtyBackend,
  ) {}

  /** Reuse the normal session constructor with the attached backend so resumed sessions share the same lifecycle. */
  adopt(id: string, opts: { cwd: string; cols: number; rows: number } & PtySessionMetadata): PtySessionState {
    if (this.attachFn === undefined) throw new SessionNotAdoptableError(id);
    const { cwd, cols, rows, ...metadata } = opts;
    const backend = this.attachFn(id);
    const session = new PtySession(id, cwd, cols, rows, [], () => backend, metadata);
    this.sessions.set(id, session);
    session.onExit(() => this.recordExit(session));
    return session.state;
  }

  create(req: CreateSessionRequest = {}): PtySessionState {
    const id = randomUUID();
    const cwd = req.cwd ?? process.cwd();
    const cols = req.cols ?? DEFAULT_COLS;
    const rows = req.rows ?? DEFAULT_ROWS;
    const command = req.command ?? [process.env["SHELL"] ?? "/bin/sh"];
    const metadata = {
      ...(req.provider !== undefined ? { provider: req.provider } : {}),
      ...(req.runnerLabel !== undefined ? { runnerLabel: req.runnerLabel } : {}),
      ...(req.workspaceId !== undefined ? { workspaceId: req.workspaceId } : {}),
      ...(req.title !== undefined ? { title: req.title } : {}),
      ...(req.restart === undefined ? {} : { restart: req.restart }),
      ...(req.permissionMode !== undefined ? { permissionMode: req.permissionMode } : {}),
    };

    const session = new PtySession(id, cwd, cols, rows, command, this.spawnFn, metadata);
    this.sessions.set(id, session);
    session.onExit(() => this.recordExit(session));

    return session.state;
  }

  list(): PtySessionState[] {
    return [...this.sessions.values()].map((s) => s.state);
  }

  listFleet(): PtySessionState[] {
    return [...this.list(), ...Array.from(this.failed.values(), ({ state }) => state)];
  }

  getReadableSession(id: string): ReadableSession {
    return this.failed.get(id)?.output ?? this.getSession(id);
  }

  private recordExit(session: PtySession): void {
    const state = session.state;
    if (this.sessions.get(state.id) !== session) return;
    this.sessions.delete(state.id);
    this.forgetSize(state.id);
    if (state.provider === undefined || state.exitCode === undefined || state.exitCode === 0) return;

    const bytesSeen = session.bytesSeen;
    const { text, offset } = session.readScrollback(Math.max(0, bytesSeen - FAILED_TAIL_BYTES), FAILED_TAIL_BYTES);
    const tail = Buffer.from(text);
    this.failed.set(state.id, {
      state,
      output: {
        bytesSeen,
        getBufferTail: (maxBytes = FAILED_TAIL_BYTES) => tail.subarray(Math.max(0, tail.length - maxBytes)).toString("utf8"),
        readScrollback: (fromByte, maxBytes = FAILED_TAIL_BYTES) => {
          const start = Math.max(fromByte, offset);
          const relative = start - offset;
          return { offset: start, text: tail.subarray(relative, relative + maxBytes).toString("utf8") };
        },
      },
    });
    if (this.failed.size > MAX_FAILED_AGENTS) {
      const oldest = this.failed.keys().next().value;
      if (oldest !== undefined) this.failed.delete(oldest);
    }
  }

  getSession(id: string): PtySession {
    const session = this.sessions.get(id);
    if (!session) throw new SessionNotFoundError(id);
    return session;
  }

  write(id: string, data: string): void {
    this.getSession(id).write(data);
  }

  /** Any client but the phone: under a phone's lease this takes the pane back (`size-lease.ts`). */
  resize(id: string, cols: number, rows: number): void {
    const session = this.getSession(id);
    const entry = this.sizes.get(id);
    if (entry !== undefined) {
      entry.lease.resized({ cols, rows });
      if (entry.timer !== undefined) clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    session.resize(cols, rows);
  }

  /** A phone holds the pane at its own size: no token starts a hold, a token renews it. */
  holdSize(id: string, size: Size, token?: number): { held: true; token: number } | { held: false } {
    const session = this.getSession(id);
    const entry = this.sizes.get(id) ?? { lease: new SizeLease(), timer: undefined };
    this.sizes.set(id, entry);
    const { cols, rows } = session.state;
    const hold = entry.lease.hold(token, size, { cols, rows }, Date.now(), this.nextSizeToken++);
    if (!hold.held) return { held: false };
    if (hold.apply !== undefined) session.resize(hold.apply.cols, hold.apply.rows);
    this.armLapse(id, entry);
    return { held: true, token: hold.token };
  }

  /** The phone left Terminal; a pane that is gone has nothing to give back. */
  releaseSize(id: string, token: number): void {
    const entry = this.sizes.get(id);
    const session = this.sessions.get(id);
    if (entry === undefined || session === undefined) return;
    const restore = entry.lease.release(token);
    if (entry.lease.holding) return;
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    if (restore !== undefined) session.resize(restore.cols, restore.rows);
  }

  private armLapse(id: string, entry: SizeEntry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    const at = entry.lease.expiresAt;
    if (at === undefined) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      const restore = entry.lease.expire(Date.now());
      if (restore !== undefined) this.sessions.get(id)?.resize(restore.cols, restore.rows);
    }, Math.max(0, at - Date.now()) + 1);
    entry.timer.unref?.();
  }

  private forgetSize(id: string): void {
    const timer = this.sizes.get(id)?.timer;
    if (timer !== undefined) clearTimeout(timer);
    this.sizes.delete(id);
  }

  kill(id: string): void {
    if (this.failed.delete(id)) return;
    const session = this.getSession(id);
    this.sessions.delete(id);
    this.forgetSize(id);
    session.kill();
  }

  /**
   * Host shutdown. Sessions that outlive the host are released, not killed — that is the
   * difference between restarting Lotus and throwing away an agent's afternoon.
   */
  stop(): void {
    for (const session of this.sessions.values()) {
      if (session.outlivesHost) continue;
      try {
        session.kill();
      } catch {
        // best-effort: session may have already exited
      }
    }
    for (const id of [...this.sizes.keys()]) this.forgetSize(id);
    this.sessions.clear();
    this.failed.clear();
  }
}
