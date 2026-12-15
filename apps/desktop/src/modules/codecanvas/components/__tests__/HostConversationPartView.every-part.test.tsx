import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { HostConversationPartView } from "../nodes/HostConversationPartView";
import { readConversationPage } from "../../services/host-conversation";

/**
 * `rest-conversation-every-part` holds one part of every type the host sends (built from its
 * typed `Part` union). The canvas drops nothing: each one reaches the node, with some words.
 */
describe("a headless cell's node with every part type the host sends", () => {
  const page = readConversationPage(
    JSON.parse(readFileSync(resolve(process.cwd(), "../../contract/fixtures/rest-conversation-every-part.json"), "utf8")),
  )!;
  const parts = page.turns[0]!.parts;

  it("reads all thirteen", () => {
    expect(parts).toHaveLength(13);
  });

  it.each(parts.map((part) => [part.type, part] as const))("draws %s with words on it", (type, part) => {
    const { container } = render(<HostConversationPartView part={part} />);
    const drawn = container.querySelector(`[data-part-type="${type}"]`);
    expect(drawn, `${type} did not reach the node`).not.toBeNull();
    expect(drawn!.textContent?.trim()).not.toBe("");
  });
});
