import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useNodeConversation } from "../useNodeConversation";
import { buildSessionRecord } from "../../services/session-record";
import { createInMemoryCanvasSessionStore } from "../../services/session-store";

const row = (providerSessionId: string, title: string) => ({ ...buildSessionRecord({ projectId: "p1", nodeId: "n1", cwd: "/x" }), providerSessionId, title });

describe("useNodeConversation", () => {
  it("follows the node's conversation id, and never shows another conversation's title", async () => {
    const store = createInMemoryCanvasSessionStore();
    await store.upsert(row("c1", "First"));
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useNodeConversation("p1", id, store), { initialProps: { id: null as string | null } });
    await act(async () => {});
    expect(result.current.conversation).toBeNull();

    rerender({ id: "c1" });
    await waitFor(() => expect(result.current.conversation?.title).toBe("First"));

    // CanvasPage writes the row first, then gives the node the id.
    await store.upsert(row("c2", "After clear"));
    rerender({ id: "c2" });
    expect(result.current.conversation).toBeNull();
    await waitFor(() => expect(result.current.conversation?.title).toBe("After clear"));
  });
});
