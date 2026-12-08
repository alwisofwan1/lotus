import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildMobileRouter, type MobileRouterDeps } from "../http-routes.js";
import { DeviceStore } from "../device-store.js";
import { PairingService } from "../pairing.js";
import { ApiError } from "../../../core/api-error.js";
import { call } from "./support/call.js";
import type { ChatGate } from "../../../types/index.js";

const GATE: ChatGate = {
  id: "gate-1", threadId: "t1", chat: "LotusBot", at: 1, tool: "lotus_chat_merge",
  title: "Merge “Fix login” into this chat's branch", target: "Fix login", reason: null,
};

/** LotusBot's approval cards live in a desktop Chat; the phone reads and answers them here (#392). */
describe("mobile approval routes", () => {
  let dir: string;
  let router: ReturnType<typeof buildMobileRouter>;
  let pairing: PairingService;
  let answered: [string, boolean][];

  function build(api: Partial<MobileRouterDeps["api"]>): void {
    const devices = new DeviceStore(join(dir, "devices.json"), () => Date.now());
    pairing = new PairingService(devices, () => Date.now());
    router = buildMobileRouter({
      api: api as MobileRouterDeps["api"], devices, pairing,
      host: { hostId: "mac", hostLabel: "Mac", mode: "client" },
      audit: () => undefined, fleetSnapshot: async () => [],
    });
  }

  async function token(): Promise<string> {
    const { code } = pairing.create();
    const res = await call(router, "POST", "/m/pair", { pairingCode: code, deviceName: "Phone" });
    return (res.json as { deviceToken: string }).deviceToken;
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "lotus-approvals-"));
    answered = [];
    build({
      listChatGates: async () => [GATE],
      answerChatGate: async (id, approve) => {
        if (id !== "gate-1") throw new ApiError(409, "card gate-2 is no longer waiting");
        answered.push([id, approve]);
        return { ok: true };
      },
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("lists the waiting cards and answers one", async () => {
    const bearer = await token();
    const listed = await call(router, "GET", "/m/approvals", undefined, bearer);
    expect(listed).toMatchObject({ status: 200, json: { approvals: [GATE], hostSupports: true } });
    const ok = await call(router, "POST", "/m/approvals/gate-1", { approve: false }, bearer);
    expect(ok.status).toBe(200);
    expect(answered).toEqual([["gate-1", false]]);
  });

  it("passes on a card already answered as 409, and needs a yes or no", async () => {
    const bearer = await token();
    expect((await call(router, "POST", "/m/approvals/gate-2", { approve: true }, bearer)).status).toBe(409);
    expect((await call(router, "POST", "/m/approvals/gate-1", {}, bearer)).status).toBe(400);
    expect((await call(router, "GET", "/m/approvals")).status).toBe(401);
  });

  it("says a host without desktop Chat has no cards, instead of failing", async () => {
    build({ listChatGates: async () => { throw new ApiError(404, "Not Found"); } });
    const bearer = await token();
    const listed = await call(router, "GET", "/m/approvals", undefined, bearer);
    expect(listed).toMatchObject({ status: 200, json: { approvals: [], hostSupports: false } });
  });
});
