import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ getOffRecord: vi.fn(), setOffRecord: vi.fn() }));
vi.mock("../../runtime/chat-runtime-client", () => ({
  attachmentPreview: () => new Promise(() => {}),
  savePastedAttachment: vi.fn(),
  listSlashItems: async () => [],
  getLotusBotSoul: vi.fn(),
  onChatRailChange: () => () => {},
  ...client,
}));

import { ChatComposer } from "../ChatComposer";

const base = { threadId: "bot-1", details: [], onSend: vi.fn(), onStop: vi.fn(), waiting: [], cwd: "/state/lotusbot", onDecide: vi.fn(), status: { mode: "send" as const, activity: null }, unread: [] };

describe("Off the record in LotusBot's composer (#402)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.getOffRecord.mockResolvedValue(false);
    client.setOffRecord.mockResolvedValue(undefined);
  });

  it("turns on and off, tells Lotus, and marks the composer while on", async () => {
    const { container } = render(<ChatComposer {...base} offRecord />);
    await act(async () => {});
    expect(client.getOffRecord).toHaveBeenCalledWith("bot-1");
    const button = screen.getByRole("button", { name: "Off the record" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(client.setOffRecord).toHaveBeenCalledWith("bot-1", true);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("form")!.hasAttribute("data-off-record")).toBe(true);
    expect(screen.getByText(/saves nothing from this chat to Memory/)).toBeTruthy();
    fireEvent.click(button);
    expect(client.setOffRecord).toHaveBeenLastCalledWith("bot-1", false);
    expect(container.querySelector("form")!.hasAttribute("data-off-record")).toBe(false);
  });

  it("shows the state Lotus holds when the chat opens again", async () => {
    client.getOffRecord.mockResolvedValue(true);
    render(<ChatComposer {...base} offRecord />);
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Off the record" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("is not in any other chat", () => {
    render(<ChatComposer {...base} />);
    expect(screen.queryByRole("button", { name: "Off the record" })).toBeNull();
    expect(client.getOffRecord).not.toHaveBeenCalled();
  });
});
