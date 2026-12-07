import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Interaction } from "../../domain/thread-event";
import { ChatRequest } from "../ChatRequest";

const gate: Interaction = {
  id: "gate-1",
  kind: "gate",
  itemId: null,
  toolName: "lotus_chat_manage · delete",
  title: "Delete chat “Old experiment”",
  target: "“Old experiment”",
  reason: "You asked to clean up chats older than a week.",
};

function card(text = "", onDecide = vi.fn()) {
  render(<ChatRequest interaction={gate} count={1} cwd={null} text={text} busy={false} onDecide={onDecide} />);
  return onDecide;
}

describe("LotusBot's approval card", () => {
  it("shows the action, the agent's reason, the tool and its target, and that only a click approves", () => {
    card();
    expect(screen.getByText("Needs your approval")).toBeTruthy();
    expect(screen.getByText("Delete chat “Old experiment”")).toBeTruthy();
    expect(screen.getByText("“You asked to clean up chats older than a week.”")).toBeTruthy();
    expect(screen.getByText("lotus_chat_manage · delete")).toBeTruthy();
    expect(screen.getByText("“Old experiment”")).toBeTruthy();
    expect(screen.getByText("Only a click approves")).toBeTruthy();
  });

  it("Approve allows; Reject denies with what the user typed, never approving it", () => {
    const onDecide = card("yes");
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onDecide).toHaveBeenLastCalledWith({ behavior: "deny", message: "yes" });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onDecide).toHaveBeenLastCalledWith({ behavior: "allow" });
  });

  it("Reject with nothing typed sends the plain refusal", () => {
    const onDecide = card();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onDecide).toHaveBeenCalledWith({ behavior: "deny", message: "The user rejected this." });
  });
});
