import type { IncomingMessage, ServerResponse } from "node:http";

import type { RouteHandler } from "../router.js";
import { readBody, readJson } from "./utils.js";
import { sendJson } from "./fleet.js";
import { spokenReadback } from "../../adapters/mobile/permission/prompt.js";
import {
  AnswerError,
  HOOK_WAIT_MS,
  buildPrompt,
  isTuiOnly,
  parseRequest,
  type HookPermissions,
} from "../../adapters/mobile/hooks/permission-hold.js";

export interface HoldDeps {
  /** Whether this host runs the pane; another host's pane is never held here. */
  isLivePane(paneId: string): boolean;
  /** The CLI session the pane's hooks last reported; a different one is a nested `claude`. */
  sessionOf(paneId: string): string | undefined;
  recordTurn(paneId: string, status: string): void;
  waitMs?: number;
}

/** An empty 200 is "no decision": the TUI dialog decides, so nothing here can stall a tool. */
function noDecision(res: ServerResponse): void {
  res.writeHead(200);
  res.end();
}

function paneHeader(req: IncomingMessage): string | undefined {
  const value = req.headers["x-lotus-pane-id"];
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** `POST /v1/hook/permission` — held open until the phone answers, the hook goes away, or the wait runs out. */
export function hookPermissionHandler(store: HookPermissions, deps: HoldDeps): RouteHandler {
  return async (req, res): Promise<void> => {
    const paneId = paneHeader(req);
    let raw = "";
    try {
      raw = await readBody(req);
    } catch {
      return noDecision(res);
    }
    const request = parseRequest(raw);
    if (paneId === undefined || request === undefined || isTuiOnly(request) || !deps.isLivePane(paneId)) {
      return noDecision(res);
    }
    const known = deps.sessionOf(paneId);
    if (known !== undefined && request.sessionId !== undefined && known !== request.sessionId) return noDecision(res);

    const { id, promise } = store.open(paneId, buildPrompt(request), request.suggestions, request.toolInput);
    // At once, not when `Notification` fires seconds later: this is what makes the phone fetch the card.
    deps.recordTurn(paneId, "needs-input");
    const closeUnanswered = (): void => {
      if (store.close(paneId, id)) deps.recordTurn(paneId, "running");
    };
    res.on("close", closeUnanswered);
    const timer = setTimeout(closeUnanswered, deps.waitMs ?? HOOK_WAIT_MS);
    const decision = await promise;
    clearTimeout(timer);
    if (res.writableEnded) return;
    if (decision === undefined) return noDecision(res);
    sendJson(res, 200, decision);
  };
}

/** `POST /api/fleet/:paneId/permission` — 409 when nothing is held, so the caller types the digit instead. */
export function answerPermissionHandler(store: HookPermissions, onAnswered?: (paneId: string) => void): RouteHandler {
  return async (req, res, params): Promise<void> => {
    const paneId = params["paneId"] ?? "";
    let key: unknown;
    try {
      key = (await readJson<{ key?: unknown }>(req)).key;
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body" });
    }
    if (typeof key !== "string" || key.trim().length === 0) return sendJson(res, 400, { error: "key is required" });
    try {
      store.answer(paneId, key);
    } catch (err) {
      if (!(err instanceof AnswerError)) throw err;
      return err.kind === "not-pending"
        ? sendJson(res, 409, { error: `pane ${paneId} holds no approval` })
        : sendJson(res, 400, { error: `key ${key} is not an option on this card` });
    }
    onAnswered?.(paneId);
    sendJson(res, 200, { ok: true, paneId });
  };
}

/** A held hook knows the request exactly, so its card beats any screen read. */
export function heldPermissionFirst(store: HookPermissions, screenRead: RouteHandler): RouteHandler {
  return async (req, res, params): Promise<void> => {
    const paneId = params["paneId"] ?? "";
    const prompt = store.promptOf(paneId);
    if (prompt === undefined) return screenRead(req, res, params);
    sendJson(res, 200, { paneId, hostSupports: true, awaiting: true, prompt, readback: spokenReadback(prompt) });
  };
}
