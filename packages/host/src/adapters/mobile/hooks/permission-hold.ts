import type { PermissionPrompt } from "../../../types/permission.js";

/** Claude's blocking `PermissionRequest` hook, held open until the phone answers (port of desktop `hook_permission.rs`). */

/** Shorter than the hook's own 600 s timeout, so the host says "no decision" before Claude gives up on the hook. */
export const HOOK_WAIT_MS = 580_000;

const ASK_USER_QUESTION = "AskUserQuestion";

const DENY_MESSAGE = "The operator denied this in Lotus.";

const TARGET_KEYS = ["command", "file_path", "notebook_path", "path", "url", "pattern", "plan"];

export interface HookPermissionRequest {
  toolName: string;
  toolInput: unknown;
  /** Claude's own "don't ask again" choices; handed back whole as `updatedPermissions`. */
  suggestions: unknown[];
  sessionId?: string;
}

export type HookDecision = {
  hookSpecificOutput: { hookEventName: "PermissionRequest"; decision: Record<string, unknown> };
};

export function parseRequest(body: string): HookPermissionRequest | undefined {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return undefined;
  }
  const record = asRecord(value);
  const toolName = typeof record?.["tool_name"] === "string" ? record["tool_name"].trim() : "";
  if (record === undefined || toolName.length === 0) return undefined;
  const sessionId = typeof record["session_id"] === "string" ? record["session_id"].trim() : "";
  return {
    toolName,
    toolInput: record["tool_input"] ?? null,
    suggestions: Array.isArray(record["permission_suggestions"]) ? record["permission_suggestions"] : [],
    ...(sessionId.length > 0 ? { sessionId } : {}),
  };
}

/** A request the card cannot carry: a multi-select or several questions keep the screen-read path. */
export function isTuiOnly(req: HookPermissionRequest): boolean {
  return req.toolName === ASK_USER_QUESTION && singleQuestion(req.toolInput) === undefined;
}

/** One single-choice `AskUserQuestion`, every option labelled; else undefined. */
function singleQuestion(input: unknown): { text: string; labels: string[] } | undefined {
  const questions = asRecord(input)?.["questions"];
  if (!Array.isArray(questions) || questions.length !== 1) return undefined;
  const q = asRecord(questions[0]);
  if (q === undefined || q["multiSelect"] === true || typeof q["question"] !== "string") return undefined;
  const options = Array.isArray(q["options"]) ? q["options"] : [];
  const labels = options.map((o: unknown) => asRecord(o)?.["label"]);
  if (labels.length === 0 || !labels.every((l): l is string => typeof l === "string")) return undefined;
  return { text: q["question"], labels };
}

const numbered = (labels: string[]): PermissionPrompt["options"] =>
  labels.map((label, i) => ({ key: String(i + 1), label, selected: i === 0 }));

function targetOf(input: unknown): string | undefined {
  const record = asRecord(input);
  const text = TARGET_KEYS.map((key) => record?.[key]).find((v): v is string => typeof v === "string");
  if (text === undefined) return undefined;
  const lines = text.split("\n");
  const line = (lines[0] ?? "").trim();
  if (line.length === 0) return undefined;
  const chars = [...line];
  const cut = chars.slice(0, 200).join("");
  return chars.length > 200 || lines.length > 1 ? `${cut}…` : cut;
}

function scopeOf(destination: unknown): string {
  if (destination === undefined || destination === "session") return "this session";
  if (destination === "localSettings" || destination === "projectSettings") return "in this project";
  if (destination === "userSettings") return "everywhere";
  return "from now on";
}

function suggestionWords(suggestion: unknown): string | undefined {
  const s = asRecord(suggestion);
  if (s === undefined) return undefined;
  const scope = scopeOf(s["destination"]);
  switch (s["type"]) {
    case "addRules":
    case "replaceRules": {
      const rules = (Array.isArray(s["rules"]) ? s["rules"] : []).flatMap((r: unknown) => {
        const rule = asRecord(r);
        if (typeof rule?.["toolName"] !== "string") return [];
        const content = rule["ruleContent"];
        return [typeof content === "string" ? `${rule["toolName"]}(${content})` : rule["toolName"]];
      });
      return rules.length > 0 ? `always allow ${rules.join(", ")} ${scope}` : undefined;
    }
    case "addDirectories": {
      const dirs = (Array.isArray(s["directories"]) ? s["directories"] : []).filter((d): d is string => typeof d === "string");
      return dirs.length > 0 ? `allow access to ${dirs.join(", ")} ${scope}` : undefined;
    }
    case "setMode":
      if (typeof s["mode"] !== "string") return undefined;
      return s["mode"] === "acceptEdits" ? `auto-accept edits ${scope}` : `switch to ${s["mode"]} mode ${scope}`;
    default:
      return undefined;
  }
}

/** The card: title like the bridge's (`Bash rm -f x`), digits as printed keys (ADR-8). */
export function buildPrompt(req: HookPermissionRequest): PermissionPrompt {
  const asked = req.toolName === ASK_USER_QUESTION ? singleQuestion(req.toolInput) : undefined;
  if (asked !== undefined) return { question: asked.text, ask: "question", options: numbered(asked.labels) };
  const target = targetOf(req.toolInput);
  const parts = req.suggestions.map(suggestionWords).filter((p): p is string => p !== undefined);
  const labels = ["Allow once", ...(parts.length > 0 ? [`Allow, and ${parts.join(" and ")}`] : []), "Deny"];
  return {
    question: target === undefined ? `Allow ${req.toolName}?` : `${req.toolName} ${target}`,
    options: numbered(labels),
  };
}

function decisionFor(prompt: PermissionPrompt, suggestions: unknown[], input: unknown, key: string): HookDecision | undefined {
  const index = prompt.options.findIndex((o) => o.key === key);
  if (index < 0) return undefined;
  if (prompt.ask === "question") {
    const asked = singleQuestion(input);
    if (asked === undefined) return undefined;
    const updatedInput = { ...asRecord(input), answers: { [asked.text]: prompt.options[index]!.label } };
    return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput } } };
  }
  const decision = index === prompt.options.length - 1
    ? { behavior: "deny", message: DENY_MESSAGE }
    : index === 0 ? { behavior: "allow" } : { behavior: "allow", updatedPermissions: suggestions };
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision } };
}

export class AnswerError extends Error {
  constructor(readonly kind: "not-pending" | "unknown-key") {
    super(kind === "not-pending" ? "no approval is held" : "key is not an option on this card");
    this.name = "AnswerError";
  }
}

interface Pending {
  id: number;
  prompt: PermissionPrompt;
  suggestions: unknown[];
  /** The tool's own input; a question's pick goes back inside it. */
  input: unknown;
  /** `undefined` is "no decision": the TUI dialog decides. */
  settle: (decision: HookDecision | undefined) => void;
}

/** At most one open request per pane: a TUI shows one dialog at a time. */
export class HookPermissions {
  private readonly pending = new Map<string, Pending>();
  private nextId = 0;

  /** A request already open for the pane is settled with "no decision", which leaves it to the TUI. */
  open(
    paneId: string,
    prompt: PermissionPrompt,
    suggestions: unknown[],
    input: unknown = null,
  ): { id: number; promise: Promise<HookDecision | undefined> } {
    this.pending.get(paneId)?.settle(undefined);
    const id = ++this.nextId;
    const promise = new Promise<HookDecision | undefined>((settle) => {
      this.pending.set(paneId, { id, prompt, suggestions, input, settle });
    });
    return { id, promise };
  }

  promptOf(paneId: string): PermissionPrompt | undefined {
    return this.pending.get(paneId)?.prompt;
  }

  isPending(paneId: string): boolean {
    return this.pending.has(paneId);
  }

  /** An unknown key leaves the card open for a real one. */
  answer(paneId: string, key: string): void {
    const open = this.pending.get(paneId);
    if (open === undefined) throw new AnswerError("not-pending");
    const decision = decisionFor(open.prompt, open.suggestions, open.input, key.trim());
    if (decision === undefined) throw new AnswerError("unknown-key");
    this.pending.delete(paneId);
    open.settle(decision);
  }

  /** The agent moved on (its own dialog was answered): the hook gets "no decision". True when one was held. */
  dismiss(paneId: string): boolean {
    const open = this.pending.get(paneId);
    if (open === undefined) return false;
    this.pending.delete(paneId);
    open.settle(undefined);
    return true;
  }

  /** Closes request `id` if it is still the open one. True when it was. */
  close(paneId: string, id: number): boolean {
    const open = this.pending.get(paneId);
    if (open?.id !== id) return false;
    this.pending.delete(paneId);
    open.settle(undefined);
    return true;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
