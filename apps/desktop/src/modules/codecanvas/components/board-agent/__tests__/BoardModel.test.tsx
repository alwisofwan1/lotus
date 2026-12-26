import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetChatModels } from "@/modules/chat/ui/ChatModel";
import type { ChatModel } from "@/modules/chat/runtime/chat-runtime-client";
import { BoardModel } from "../BoardModel";

const LISTS: Record<string, ChatModel[]> = {
  claude: [
    { value: "default", resolvedModel: "claude-opus-9", displayName: "Default", description: "" },
    { value: "opus", resolvedModel: "claude-opus-9", displayName: "Opus 9", description: "", efforts: ["low", "high"] },
    { value: "haiku", resolvedModel: "claude-haiku-9", displayName: "Haiku 9", description: "", efforts: [] },
  ],
  codex: [{ value: "gpt-9", displayName: "GPT-9", description: "", isDefault: true, efforts: ["low", "high"], defaultEffort: "low" }],
};
const runtime = vi.hoisted(() => ({ listChatModels: vi.fn() }));
vi.mock("@/modules/chat/runtime/chat-runtime-client", () => runtime);

const make = (props: Partial<Parameters<typeof BoardModel>[0]> = {}) => {
  const spies = { onRunner: vi.fn(), onModel: vi.fn(), onDone: vi.fn() };
  render(<BoardModel runner="claude" model={null} composerRef={createRef()} {...spies} {...props} />);
  return spies;
};

beforeEach(() => {
  forgetChatModels();
  runtime.listChatModels.mockImplementation(async (runner: string) => LISTS[runner]);
});

describe("BoardModel", () => {
  it("names the default model, and picks a model and an effort without closing", async () => {
    const { onModel, onDone } = make();
    fireEvent.click(await screen.findByRole("button", { name: "Opus 9" }));
    expect(screen.getAllByRole("button", { name: /^(Claude|Codex|Antigravity|API)$/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Claude", "Codex"]);
    fireEvent.click(screen.getByRole("button", { name: "Haiku 9" }));
    expect(onModel).toHaveBeenLastCalledWith({ model: "haiku", label: "Haiku 9", effort: null });
    fireEvent.click(screen.getByRole("button", { name: "High" }));
    expect(onModel).toHaveBeenLastCalledWith({ model: "opus", label: "Opus 9 · High", effort: "high" });

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("shows the effort the agent uses, switches agent, and closes on a press outside", async () => {
    const { onRunner } = make({ runner: "codex" });
    fireEvent.click(await screen.findByRole("button", { name: "GPT-9 Low" }));
    fireEvent.click(screen.getByRole("button", { name: "Claude" }));
    expect(onRunner).toHaveBeenCalledWith("claude");
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says what was picked when the list cannot be read", async () => {
    runtime.listChatModels.mockRejectedValue(new Error("Claude is not signed in"));
    make({ model: { model: "opus", label: "Opus 9 · High", effort: "high" } });
    fireEvent.click(screen.getByRole("button", { name: "Opus 9 · High" }));
    expect(await screen.findByText("Claude is not signed in")).toBeTruthy();
  });
});
