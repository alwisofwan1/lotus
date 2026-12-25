import { describe, expect, it } from "vitest";

import { detectedServer } from "../detected-server";
import type { ThreadState } from "../thread-state";

const state = (...items: object[]) => ({ turns: [{ items: items.map((item) => ({ item })) }] }) as unknown as ThreadState;

describe("detectedServer", () => {
  it("takes the newest local address the agent ran or said", () => {
    const s = state(
      { id: "a", kind: "command", status: "completed", command: "bun run dev", description: null, output: "  ➜  Local:   http://localhost:5173/\n" },
      { id: "b", kind: "agentMessage", status: "completed", text: "It runs on http://0.0.0.0:3000/login." },
    );
    expect(detectedServer(s)).toEqual({ url: "http://localhost:3000/login", command: null });
    expect(detectedServer(state(s.turns[0].items[0].item))).toEqual({ url: "http://localhost:5173/", command: "bun run dev" });
  });

  it("ignores addresses that are not this machine", () => {
    expect(detectedServer(state({ id: "a", kind: "agentMessage", status: "completed", text: "See https://example.com:3000" }))).toBeNull();
    expect(detectedServer(null)).toBeNull();
  });
});
