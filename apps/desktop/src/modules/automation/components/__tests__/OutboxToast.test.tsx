import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import type { AutomationClient, AutomationDraft, HeldSend, OutboxOutcome } from "../../services/automation-api";
import { OutboxToast } from "../OutboxToast";

const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("OutboxToast", () => {
  const before = env.IS_REACT_ACT_ENVIRONMENT;
  afterEach(() => {
    env.IS_REACT_ACT_ENVIRONMENT = before;
    document.body.replaceChildren();
  });

  it("names the item even when its outcome comes the moment the toast is on screen", async () => {
    let emit: (outcome: OutboxOutcome) => void = () => undefined;
    const client = { onOutbox: (listener: typeof emit) => { emit = listener; return () => undefined; } } as unknown as AutomationClient;
    const held: HeldSend[] = [{ draftId: "d1", kind: "send", dueMs: Date.now() + 5_000, covers: ["d1"] }];
    const items = [{ id: "d1", subject: "acme/acme-web#42" }] as AutomationDraft[];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    env.IS_REACT_ACT_ENVIRONMENT = true;
    act(() => root.render(<OutboxToast client={client} held={[]} heldItems={[]} />));

    // Without act, as in the app: React runs its passive effects some time after the toast is drawn.
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const drawn = new Promise<void>((done) => {
      const watch = new MutationObserver(() => {
        watch.disconnect();
        emit({ draftId: "d1", kind: "send", ok: true, message: null, url: null });
        done();
      });
      watch.observe(host, { childList: true, subtree: true });
    });
    root.render(<OutboxToast client={client} held={held} heldItems={items} />);
    await drawn;
    await expect.poll(() => host.textContent).toContain("Review sent · acme/acme-web#42");
    root.unmount();
  });
});
