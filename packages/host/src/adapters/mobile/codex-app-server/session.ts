import { spawn, type ChildProcess } from "node:child_process";
import { agentSpawnEnv } from "../../../core/agent-env.js";
import { createLogger } from "../../../core/logger.js";

import { JsonRpcError, JsonRpcStdio, type JsonRpcServerRequest } from "../structured/jsonrpc-stdio.js";
import { NativeConversation } from "./native-conversation.js";
import { codexRateLimit } from "./rate-limits.js";
import type { PromptAttachment, ProviderUsage } from "../../../types/provider-bridge.js";
import { codexInput } from "../structured/bridges/prompt-blocks.js";
import { withLotusNote } from "../../../core/lotus-note.js";
import { ApprovalHost, type ApprovalAnswer, type GateAsk } from "../structured/bridges/claude/approval-host.js";
import { GATE_HOLD_MS, GATE_SOCKET_ENV } from "../structured/bridges/claude/gate-hook.js";
import { fallbackDecision, gateHookTrusted, type CodexGateFiles } from "./gate.js";

const log = createLogger();

/**
 * One Codex thread over `codex app-server`, no terminal. `initialized` is a required
 * notification; `sandbox` is a **string** (the object form is rejected). Approvals are server
 * requests answered through [`decide`]; Codex waits.
 */
export interface CodexSessionOptions {
  paneId: string;
  cwd: string;
  /** `never` runs unattended; `on-request` routes approvals to the phone. */
  approvalPolicy: "never" | "on-request" | "untrusted";
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  model?: string;
  effort?: string;
  /** Continue this thread (`thread/resume`) instead of starting one. */
  resumeThreadId?: string;
  /** A chat LotusBot started (#398): its hook, installed already, holds risky commands for the desktop's card. */
  gate?: CodexGateFiles;
  /** The binary, so a test can point at a fake. */
  command?: string;
  args?: string[];
}

interface OpenApproval {
  resolve: (decision: string) => void;
}

export class CodexAppServerSession {
  readonly conversation: NativeConversation;
  private startedTurn: string | undefined;
  private readonly child: ChildProcess;
  private readonly rpc: JsonRpcStdio;
  private rateLimit: ProviderUsage | undefined;
  private threadId: string | undefined;
  private readonly approvals = new Map<string, OpenApproval>();
  private nextApproval = 0;
  private exited: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  private readonly gateHost: ApprovalHost | undefined;
  /** Gated, but Codex will not run the hook: its approval requests stand in (`gate.ts`). */
  private gateFallback = false;
  private readonly gates = new Map<string, (answer: ApprovalAnswer) => void>();
  private nextGate = 0;

  constructor(private readonly opts: CodexSessionOptions) {
    this.conversation = new NativeConversation(opts.paneId);
    this.gateHost = opts.gate === undefined
      ? undefined
      : new ApprovalHost({
          paneId: opts.paneId,
          onRequest: () => Promise.resolve({ behavior: "deny", message: "This cell takes only gate requests." }),
          onGate: (ask) => this.holdGate(ask),
        });
    const gateEnv = this.gateHost === undefined ? {} : { [GATE_SOCKET_ENV]: this.gateHost.socketPath };
    this.child = spawn(opts.command ?? "codex", opts.args ?? ["app-server"], {
      cwd: opts.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: agentSpawnEnv(process.env, { LOTUS_PANE_ID: opts.paneId, ...gateEnv }),
    });
    this.child.on("exit", (code, signal) => { this.exited = { code, signal }; });
    if (this.child.stdout === null || this.child.stdin === null) {
      throw new Error("codex app-server: stdio pipes were not created");
    }
    this.rpc = new JsonRpcStdio(this.child.stdout, this.child.stdin);
    this.rpc.onNotification((n) => {
      if (n.method === "account/rateLimits/updated") {
        this.rateLimit = codexRateLimit(n.params) ?? this.rateLimit;
        return;
      }
      if (n.method === "error" && isUsageLimit(n.params)) this.readLimitAfterFailure();
      this.conversation.apply(n.method, n.params);
    });
    this.rpc.onServerRequest((req) => this.onServerRequest(req));
  }

  get alive(): boolean {
    return this.exited === undefined;
  }

  usage(): ProviderUsage | undefined {
    return this.rateLimit;
  }

  /** A turn failed on the limit: codex sends no `codex` bucket then, so ask for the reset itself. */
  private readLimitAfterFailure(): void {
    this.rateLimit = { status: "rejected", window: "usage" };
    this.rpc.request("account/rateLimits/read", {})
      .then((result) => { this.rateLimit = codexRateLimit(result) ?? this.rateLimit; })
      .catch((error: unknown) => log.warn("codex.rate_limits_read_failed", { paneId: this.opts.paneId, error: String(error) }));
  }

  get thread(): string | undefined {
    return this.threadId;
  }

  async start(): Promise<void> {
    await this.rpc.request("initialize", {
      clientInfo: { name: "lotus-pocket-host", title: "Lotus", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    this.rpc.notify("initialized");
    if (this.opts.gate !== undefined) {
      const listed = await this.rpc.request("hooks/list", { cwds: [this.opts.cwd] }).catch(() => null);
      this.gateFallback = !gateHookTrusted(listed, this.opts.gate.scriptPath);
      if (this.gateFallback) log.warn("codex.gate_untrusted", { paneId: this.opts.paneId, script: this.opts.gate.scriptPath });
    }
    const posture = {
      cwd: this.opts.cwd,
      // Without the hook, Codex must ask before a command so a risky one can get the card.
      approvalPolicy: this.gateFallback ? "untrusted" : this.opts.approvalPolicy,
      sandbox: this.opts.sandbox,
      ...(this.opts.model === undefined ? {} : { model: this.opts.model }),
    };
    // Probed 2026-11-20 (codex 0.171): resume keeps the context and replays no old items.
    const resume = this.opts.resumeThreadId;
    const result = (await (resume === undefined
      ? this.rpc.request("thread/start", { ...posture, ephemeral: false })
      : this.rpc.request("thread/resume", { ...posture, threadId: resume, excludeTurns: true }))) as { thread?: { id?: string } };
    if (typeof result.thread?.id !== "string") throw new Error("codex returned no thread id");
    this.threadId = result.thread.id;
  }

  /** One operator ask → one turn. Resolves when Codex has accepted the turn, not when it ends. */
  async prompt(text: string, attachments: readonly PromptAttachment[] = [], note?: string): Promise<void> {
    if (this.threadId === undefined) throw new Error("session not started");
    try {
      const result = (await this.rpc.request("turn/start", {
        threadId: this.threadId,
        input: turnInput(text, attachments, note),
        ...(this.opts.effort === undefined ? {} : { effort: this.opts.effort }),
      })) as { turn?: { id?: unknown } } | undefined;
      // Known before `turn/started` arrives, so a message right behind this one steers it.
      if (typeof result?.turn?.id === "string") this.startedTurn = result.turn.id;
    } catch (err) {
      this.conversation.refuse(text, err instanceof Error ? err.message : String(err));
    }
  }

  /** A message while a turn runs steers it (#416); otherwise, or if it ended meanwhile, it starts the next. */
  async send(text: string, attachments: readonly PromptAttachment[] = [], note?: string): Promise<void> {
    const running = this.runningTurn();
    if (this.threadId !== undefined && running !== undefined) {
      try {
        await this.rpc.request("turn/steer", { threadId: this.threadId, expectedTurnId: running, input: turnInput(text, attachments, note) });
        return;
      } catch {
        // The turn ended between the check and the steer.
      }
    }
    await this.prompt(text, attachments, note);
  }

  private runningTurn(): string | undefined {
    const turns = this.conversation.page().turns;
    const open = [...turns].reverse().find((t) => t.endedAt === undefined);
    if (open !== undefined) return open.turnId;
    const started = this.startedTurn;
    return started !== undefined && !turns.some((t) => t.turnId === started) ? started : undefined;
  }

  async interrupt(): Promise<void> {
    if (this.threadId === undefined) return;
    const open = [...this.conversation.page().turns].reverse().find((t) => t.endedAt === undefined);
    if (open === undefined) return;
    await this.rpc.request("turn/interrupt", { threadId: this.threadId, turnId: open.turnId });
  }

  /** The phone's answer to a pending approval, by printed digit. Returns whether one was waiting. */
  decide(key: string): boolean {
    const pending = this.conversation.pendingPermission();
    if (pending === undefined) return false;
    const decision = this.conversation.decide(pending.requestId, key);
    const open = this.approvals.get(pending.requestId);
    if (decision === undefined || open === undefined) return false;
    this.approvals.delete(pending.requestId);
    open.resolve(decision);
    return true;
  }

  /** The desktop's verdict on a gate card. False when nothing waits under `requestId`. */
  answerGate(requestId: string, allow: boolean, message?: string): boolean {
    const release = this.gates.get(requestId);
    if (release === undefined) return false;
    release(allow ? { behavior: "allow" } : { behavior: "deny", message: message ?? "The user rejected this on the approval card." });
    return true;
  }

  close(): void {
    for (const open of this.approvals.values()) open.resolve("decline");
    this.approvals.clear();
    for (const [, release] of this.gates) release({ behavior: "deny", message: "The cell was closed." });
    this.gateHost?.close();
    if (this.alive) this.child.kill();
  }

  /** The hook (or the fallback) found a risky command: a `gate` part, held until the desktop answers or the hold ends. */
  private holdGate(ask: GateAsk): Promise<ApprovalAnswer> {
    const requestId = `g${this.nextGate++}`;
    this.conversation.requestGate(requestId, ask);
    return new Promise<ApprovalAnswer>((resolve) => {
      const timer = setTimeout(
        () => release({ behavior: "deny", message: "Lotus got no answer from the approval card in time; the command did not run." }),
        GATE_HOLD_MS,
      );
      const release = (answer: ApprovalAnswer): void => {
        clearTimeout(timer);
        this.gates.delete(requestId);
        this.conversation.settleGate(requestId, answer.behavior === "allow" ? "approved" : "rejected");
        resolve(answer);
      };
      this.gates.set(requestId, release);
    });
  }

  private onServerRequest(req: JsonRpcServerRequest): Promise<unknown> {
    if (this.gateFallback && req.method === "item/commandExecution/requestApproval") {
      const fullAccess = this.opts.approvalPolicy === "never";
      return fallbackDecision(req.params, fullAccess, (ask) => this.holdGate(ask).then((a) => a.behavior === "allow"))
        .then((decision) => (decision === null ? this.askOperator(req) : { decision }));
    }
    if (this.gateFallback && req.method === "item/fileChange/requestApproval" && this.opts.approvalPolicy === "never") {
      return Promise.resolve({ decision: "accept" });
    }
    return this.askOperator(req);
  }

  private askOperator(req: JsonRpcServerRequest): Promise<unknown> {
    if (req.method === "item/commandExecution/requestApproval" || req.method === "item/fileChange/requestApproval") {
      const requestId = `a${this.nextApproval++}`;
      const part = this.conversation.requestApproval(req.method, req.params, requestId);
      if (part === undefined) return Promise.resolve({ decision: "decline" });
      return new Promise((resolve) => {
        this.approvals.set(requestId, { resolve: (decision) => resolve({ decision }) });
      });
    }
    // `item/tool/requestUserInput`, elicitations, permissions: not surfaced yet. Refusing is
    // what keeps the turn moving; a hang here would look like a frozen agent on the phone.
    return Promise.reject(new JsonRpcError(-32601, `Lotus does not handle ${req.method}`));
  }
}

function isUsageLimit(params: unknown): boolean {
  const error = (params as { error?: { codexErrorInfo?: unknown } } | undefined)?.error;
  return error?.codexErrorInfo === "usageLimitExceeded";
}

function turnInput(text: string, attachments: readonly PromptAttachment[], note: string | undefined): unknown[] {
  const said = withLotusNote(text, note);
  return attachments.length === 0 ? [{ type: "text", text: said }] : codexInput(said, attachments);
}
