import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

vi.mock("@/lib/tauri-api", () => ({ getUsageSnapshot: async () => [] }));
vi.mock("../../runtime/chat-runtime-client", () => ({ listChatModels: async () => [{ value: "b", displayName: "Model B", description: "" }] }));

import type { UsageAccount } from "@/modules/workspace-shell/services/usage";
import { ChatSetup } from "../ChatSetup";

const acct = (account: string, used: number): UsageAccount => ({
  provider: "claude",
  account,
  plan: "team",
  inUse: false,
  windows: [{ kind: "session", group: "session", usedPercent: used, resetsAtMs: null, windowMinutes: 300 }],
  error: null,
});

const onModel = vi.fn(async () => {});
const onHandoff = vi.fn();
const onAccount = vi.fn(async () => {});
const onPermission = vi.fn(async () => {});
const MODELS = [
  { value: "a", displayName: "Model A", description: "", isDefault: true },
  { value: "b", displayName: "Model B", description: "" },
];

function setup(over: Partial<ComponentProps<typeof ChatSetup>> = {}) {
  return render(
    <ChatSetup
      model={{ models: MODELS, error: null, current: "a", runner: "claude", onPick: onModel, onHandoff }}
      accounts={[acct("acme", 38), acct("initech", 86)]}
      account="acme"
      permission="default"
      locked={false}
      onOpen={() => {}}
      onAccount={onAccount}
      onPermission={onPermission}
      {...over}
    />,
  );
}
const open = () => fireEvent.click(screen.getByRole("button", { name: /^Setup:/ }));

describe("the composer's setup button", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says the whole setup in one button", () => {
    setup();
    expect(screen.getByRole("button", { name: "Setup: Model A, acme, 62% left, Ask before edits" })).toBeTruthy();
  });

  it("changes model, account and permission in one sheet that stays open", async () => {
    setup();
    open();
    const sheet = within(screen.getByRole("dialog", { name: "Setup" }));
    await act(async () => void fireEvent.click(sheet.getByRole("button", { name: "Model B" })));
    await act(async () => void fireEvent.click(sheet.getByRole("button", { name: /initech/ })));
    await act(async () => void fireEvent.click(sheet.getByRole("button", { name: "Allow everything" })));
    expect(onModel).toHaveBeenCalledWith("b", "Model B", undefined, undefined);
    expect(onAccount).toHaveBeenCalledWith("initech");
    expect(onPermission).toHaveBeenCalledWith("bypassPermissions", "Allow everything");
    expect(screen.getByRole("dialog", { name: "Setup" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("locks account and permission while a reply runs, not the model", async () => {
    setup({ locked: true });
    open();
    expect((screen.getByRole("button", { name: /initech/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Plan only" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Locked until the reply ends")).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Model B" })));
    expect(onModel).toHaveBeenCalled();
  });

  it("starts a handoff from the icon beside the agents", async () => {
    setup();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Handoff to new chat" }));
    fireEvent.click(await screen.findByRole("button", { name: "Model B" }));
    expect(onHandoff).toHaveBeenCalledWith(expect.objectContaining({ runner: "claude", model: "b" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows only what the runner has", () => {
    setup({ accounts: [], permission: null });
    expect(screen.getByRole("button", { name: "Setup: Model A" })).toBeTruthy();
    open();
    expect(screen.queryByText("The agent may")).toBeNull();
    expect(screen.queryByText("Account")).toBeNull();
  });
});
