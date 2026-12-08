import type { Router } from "../../server/router.js";
import type { ApiClient } from "../../core/api-client.js";
import { ApiError } from "../../core/api-error.js";
import { body_, send, type GuardedRoute } from "./http-util.js";

export interface ApprovalRouteDeps {
  api: ApiClient;
  guarded: GuardedRoute;
}

/**
 * `/m/approvals` — LotusBot's approval cards waiting in a desktop Chat, for Pocket's Needs you
 * (#392). Forwarded to the desktop; the first answer wins there, so a late one is its 409.
 */
export function addApprovalRoutes(router: Router, deps: ApprovalRouteDeps): void {
  const { guarded } = deps;

  router.add("GET", "/m/approvals", guarded(async ({ res }) => {
    try {
      send(res, 200, { approvals: await deps.api.listChatGates(), hostSupports: true });
    } catch (err) {
      // A Standalone Host, or a desktop before #392: no cards here, which is not a fault.
      if (err instanceof ApiError && err.status === 404) return send(res, 200, { approvals: [], hostSupports: false });
      throw err;
    }
  }));

  router.add("POST", "/m/approvals/:id", guarded(async ({ req, res, params }) => {
    const body = await body_(req, res);
    if (body === undefined) return;
    const approve = body["approve"];
    if (typeof approve !== "boolean") return send(res, 400, { error: "approve must be true or false" });
    try {
      send(res, 200, await deps.api.answerChatGate(params["id"] ?? "", approve));
    } catch (err) {
      if (err instanceof ApiError) return send(res, err.status, { error: err.message });
      throw err;
    }
  }));
}
