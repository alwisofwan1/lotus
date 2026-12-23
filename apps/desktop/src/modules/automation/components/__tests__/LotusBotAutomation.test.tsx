import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@/modules/lotus-settings/lotus-settings-context", () => ({ useLotusSettings: () => ({ openSettings }) }));

import type { Automation, AutomationClient } from "../../services/automation-api";
import { LotusBotAutomation } from "../LotusBotAutomation";

const watch: Automation = {
  id: "w",
  name: "LotusBot watch",
  enabled: true,
  triggerKind: "watch",
  actionKind: "lotusbot_watch",
  config: null,
  slack: null,
  github: null,
  schedule: null,
  prompt: null,
  createdAtMs: 1,
  nextRunMs: null,
};

describe("the page of an automation LotusBot owns", () => {
  it("says what it does, turns off, and leads to its settings", async () => {
    const setEnabled = vi.fn(async () => {
      throw "disk full";
    });
    render(<LotusBotAutomation automation={watch} runs={[]} client={{ setEnabled } as unknown as AutomationClient} onBack={() => {}} />);
    expect(screen.getByText(/looks for new messages to you/)).toBeInTheDocument();
    expect(screen.queryByText(/pull request/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(openSettings).toHaveBeenCalledWith({ section: "lotusbot" });
    fireEvent.click(screen.getByRole("switch", { name: "Turn off" }));
    await act(async () => {});
    expect(setEnabled).toHaveBeenCalledWith("w", false);
    expect(screen.getByRole("alert").textContent).toBe("disk full");
  });
});
