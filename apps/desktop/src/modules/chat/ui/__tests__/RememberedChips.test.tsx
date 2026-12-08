import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/modules/lotus-settings/lotus-settings-context", () => ({
  useLotusSettings: () => ({ open: false, openSettings: settings.open, closeSettings: () => {} }),
}));
vi.mock("../../runtime/chat-runtime-client", () => ({ getLotusBotSoul: vi.fn(), onChatRailChange: () => () => {} }));

import { LotusBotFolderContext, RememberedChips } from "../LotusBotMark";

const paths = ["/state/lotusbot/memory/review-habits.md", "/state/lotusbot/memory/MEMORY.md"];

describe("RememberedChips (#386)", () => {
  it("shows one chip per note in LotusBot's chat, and opens Settings › LotusBot on a click", () => {
    render(
      <LotusBotFolderContext.Provider value="/state/lotusbot">
        <RememberedChips paths={paths} />
      </LotusBotFolderContext.Provider>,
    );
    const chip = screen.getByRole("button", { name: /Remembered · review-habits/ });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(chip);
    expect(settings.open).toHaveBeenCalledWith({ section: "lotusbot" });
  });

  it("shows nothing in any other chat", () => {
    const { container } = render(<RememberedChips paths={paths} />);
    expect(container).toBeEmptyDOMElement();
  });
});
