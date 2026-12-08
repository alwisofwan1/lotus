// LotusBot's approval gate for a Codex chat it started (#394, ADR-0070 §9). Claude gets an SDK
// hook in-process (`gate.ts`); Codex runs its tools in its own process, so the hook is a script.
//
// Probed against Codex 0.174 on 2026-12-08:
// - A hook passed in the session's config is listed as `sessionFlags` / `untrusted` and never runs.
//   Only a hook in `~/.codex/hooks.json` the user trusted runs, so Lotus registers its own
//   (`codex-gate.sh`, `codex_hooks.rs`) and the user trusts it once.
// - A trusted PreToolUse hook runs in full access (`approvalPolicy: never`) and also for a command
//   the user's Codex rules allow (`git push -u origin`); its `deny` stops the command.
// - `permissionDecision: "ask"` is ignored in full access, so the hook itself waits for the card:
//   it posts the payload here and prints what this answers.
// Until the hook is trusted, the chat falls back to Codex's approval requests (`untrusted`
// policy): risky commands get the card, the rest are accepted as the user's mode would. Commands
// the user's Codex rules allow skip that path; only the hook catches those.

import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";

import { askAboutCommand, currentBranch, denyOutput, type GateAnswer, type GateAsk } from "./gate";

type AskGate = (ask: GateAsk) => Promise<GateAnswer>;

/** The env a gated Codex process needs: where its hook posts, and which instance's hook answers. */
export interface GateEnv {
  LOTUS_CODEX_GATE_URL: string;
  LOTUS_CODEX_GATE_TOKEN: string;
  LOTUS_CODEX_GATE_SCRIPT: string;
}

/** What the hook prints for one PreToolUse payload: nothing to let it run, or a refusal. */
export async function hookAnswer(
  threadId: string,
  payload: unknown,
  askGate: AskGate,
  branchOf: (cwd: string) => string | null = currentBranch,
): Promise<Record<string, unknown>> {
  const input = (payload ?? {}) as { hook_event_name?: unknown; tool_name?: unknown; tool_input?: { command?: unknown; description?: unknown }; cwd?: unknown };
  if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Bash") return {};
  const command = typeof input.tool_input?.command === "string" ? input.tool_input.command : "";
  const description = typeof input.tool_input?.description === "string" ? input.tool_input.description : null;
  const answer = await askAboutCommand(threadId, command, description, typeof input.cwd === "string" ? input.cwd : null, askGate, branchOf);
  // Approved: say nothing, so Codex runs it as the chat's own mode would.
  return !answer || answer.verdict === "approved" ? {} : denyOutput(answer);
}

/** The local endpoint every gated Codex chat's hook posts to; one per bridge, started on first use. */
export class CodexGate {
  private server: Server | null = null;
  private base: Promise<string> | null = null;
  private readonly token = randomUUID();
  private readonly threads = new Set<string>();

  constructor(
    private readonly askGate: AskGate,
    private readonly script: string,
  ) {}

  /** Registers a chat and gives the env its Codex process runs with. */
  async envFor(threadId: string): Promise<GateEnv> {
    this.threads.add(threadId);
    const base = await this.listen();
    return { LOTUS_CODEX_GATE_URL: `${base}/gate/${encodeURIComponent(threadId)}`, LOTUS_CODEX_GATE_TOKEN: this.token, LOTUS_CODEX_GATE_SCRIPT: this.script };
  }

  forget(threadId: string): void {
    this.threads.delete(threadId);
  }

  close(): void {
    this.server?.close();
  }

  private listen(): Promise<string> {
    this.base ??= new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.serve(req).then(
          ({ status, body }) => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(body));
          },
          () => {
            // The hook's curl fails on a non-2xx answer and then denies.
            res.writeHead(500);
            res.end();
          },
        );
      });
      // A long card wait must not be cut by Node's default request timeout.
      server.requestTimeout = 0;
      server.headersTimeout = 0;
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return reject(new Error("the Codex gate has no port"));
        resolve(`http://127.0.0.1:${address.port}`);
      });
      this.server = server;
    });
    return this.base;
  }

  private async serve(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
    if (req.method !== "POST" || req.headers.authorization !== `Bearer ${this.token}`) return { status: 403, body: {} };
    const threadId = decodeURIComponent(/^\/gate\/([^/?]+)$/.exec(req.url ?? "")?.[1] ?? "");
    if (!this.threads.has(threadId)) return { status: 404, body: {} };
    let text = "";
    for await (const chunk of req) text += chunk;
    return { status: 200, body: await hookAnswer(threadId, JSON.parse(text), this.askGate) };
  }
}

/** Whether `hooks/list` shows this instance's gate hook as one Codex will run here. */
export function gateHookTrusted(listed: unknown, script: string): boolean {
  const entries = Array.isArray(listed) ? listed : ((listed as { data?: unknown } | null)?.data ?? []);
  return (entries as Array<{ hooks?: Array<Record<string, unknown>> }>).some((entry) =>
    (entry.hooks ?? []).some(
      (hook) =>
        hook.eventName === "preToolUse" &&
        typeof hook.command === "string" &&
        hook.command.includes(script) &&
        hook.trustStatus === "trusted" &&
        hook.enabled !== false,
    ),
  );
}

/**
 * The fallback's answer to Codex asking before a command: the card for a risky one, and for the
 * rest what the chat's own mode decides (`ownMode`: accept in full access, else the usual question).
 * Null means "not decided here".
 */
export async function fallbackAnswer(
  threadId: string,
  params: { command?: unknown; cwd?: unknown; reason?: unknown },
  fullAccess: boolean,
  askGate: AskGate,
  branchOf: (cwd: string) => string | null = currentBranch,
): Promise<{ decision: "accept" | "decline" } | null> {
  const command = unwrapShell(typeof params.command === "string" ? params.command : "");
  const reason = typeof params.reason === "string" ? params.reason : null;
  const answer = await askAboutCommand(threadId, command, reason, typeof params.cwd === "string" ? params.cwd : null, askGate, branchOf);
  if (answer) return { decision: answer.verdict === "approved" ? "accept" : "decline" };
  return fullAccess ? { decision: "accept" } : null;
}

/**
 * "/bin/zsh -lc 'git push'" → "git push": an approval request names the shell Codex runs the
 * command in, the hook does not. Same rule as `shownCommand` in the Codex translator.
 */
export function unwrapShell(command: string): string {
  const m = /^\S*\/(?:ba|z)?sh -l?c ([\s\S]*)$/.exec(command);
  if (!m) return command;
  const inner = m[1];
  if (/^'[\s\S]*'$/.test(inner)) return inner.slice(1, -1).replace(/'\\''/g, "'");
  if (/^"[\s\S]*"$/.test(inner)) return inner.slice(1, -1).replace(/\\"/g, '"');
  return inner;
}
