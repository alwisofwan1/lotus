import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Interaction } from "../../domain/thread-event";
import { ChatRequest } from "../ChatRequest";

const files = vi.hoisted(() => ({ soul: "Tone: neutral.\nAsk before you guess.", profile: "" }));

vi.mock("../../runtime/chat-runtime-client", () => ({
  getLotusBotSoul: vi.fn(async () => ({ soul: { name: "LotusBot", avatar: null, body: files.soul }, bytes: 0, cap: 4096 })),
  getLotusBotProfile: vi.fn(async () => ({ text: files.profile, bytes: 0, cap: 4096 })),
  onChatRailChange: vi.fn(() => () => {}),
}));

const proposal: Interaction = {
  id: "gate-9",
  kind: "proposal",
  itemId: null,
  target: "soul",
  toolName: "Soul change",
  file: "soul.md",
  title: "Casual tone",
  reason: "You asked me to talk more casually.",
  before: "Tone: neutral.\nAsk before you guess.",
  after: "Tone: casual and warm.\nAsk before you guess.",
};

async function card(text = "", onDecide = vi.fn()) {
  render(<ChatRequest interaction={proposal} count={1} cwd={null} text={text} busy={false} onDecide={onDecide} />);
  await act(async () => {});
  return onDecide;
}

describe("LotusBot's proposal card (#389)", () => {
  beforeEach(() => {
    files.soul = proposal.before;
  });

  it("names the file and shows the removed and added lines, and the whole file on request", async () => {
    await card();
    expect(screen.getByText("Soul")).toBeTruthy();
    expect(screen.getByText("Casual tone")).toBeTruthy();
    expect(screen.getByText("“You asked me to talk more casually.”")).toBeTruthy();
    expect(screen.getByText("Tone: neutral.").getAttribute("data-sign")).toBe("-");
    expect(screen.getByText("Tone: casual and warm.").getAttribute("data-sign")).toBe("+");
    expect(screen.getByText("1 added · 1 removed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Whole file" }));
    expect(screen.queryByText("Tone: neutral.")).toBeNull();
    expect(screen.getByText("Ask before you guess.")).toBeTruthy();
  });

  it("Apply allows; Keep current denies with the typed note, or the plain one", async () => {
    const onDecide = await card("yes");
    fireEvent.click(screen.getByRole("button", { name: "Keep current" }));
    expect(onDecide).toHaveBeenLastCalledWith({ behavior: "deny", message: "yes" });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onDecide).toHaveBeenLastCalledWith({ behavior: "allow" });
  });

  it("turns Apply off when the file was edited since the proposal, so the edit is not overwritten", async () => {
    files.soul = "Edited in Settings.";
    const onDecide = await card();
    expect(screen.getByText(/was edited in Settings after this was proposed/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep current" }));
    expect(onDecide).toHaveBeenCalledWith({ behavior: "deny", message: "The user kept the current text." });
  });
});
