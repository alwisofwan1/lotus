import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  file: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock("@/lib/tauri-api", () => ({ isTauri: () => false, getSettings: tauri.getSettings, saveSettings: tauri.saveSettings }));
vi.mock("@/modules/chat/runtime/chat-runtime-client", () => ({
  listChatModels: vi.fn().mockResolvedValue([
    { value: "opus", displayName: "Opus 5.5", description: "", efforts: ["low", "high"] },
    { value: "haiku", displayName: "Haiku 5.5", description: "" },
  ]),
}));

import { SETTINGS_SAVE_DEBOUNCE_MS } from "../hooks/useSettingsFile";
import { LotusBotSection } from "../sections/LotusBotSection";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  tauri.file = { editorPreference: "cursor" };
  tauri.getSettings.mockReset().mockImplementation(async () => structuredClone(tauri.file));
  tauri.saveSettings.mockReset().mockImplementation(async (next: Record<string, unknown>) => {
    tauri.file = next;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const settle = () => act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));

describe("Settings › LotusBot", () => {
  it("saves the model, then an effort that model takes, under lotusbot", async () => {
    render(<LotusBotSection />);
    const model = await screen.findByRole("combobox", { name: "LotusBot model" });
    await screen.findByRole("option", { name: "Opus 5.5" });
    expect(screen.getByRole("combobox", { name: "LotusBot effort" })).toBeDisabled();

    fireEvent.change(model, { target: { value: "opus" } });
    await settle();
    expect(tauri.file).toEqual({ editorPreference: "cursor", lotusbot: { model: "opus" } });

    fireEvent.change(screen.getByRole("combobox", { name: "LotusBot effort" }), { target: { value: "high" } });
    await settle();
    expect(tauri.file).toEqual({ editorPreference: "cursor", lotusbot: { model: "opus", effort: "high" } });
  });

  it("starts at 3 threads running at once and saves another number", async () => {
    render(<LotusBotSection />);
    const cap = await screen.findByRole("combobox", { name: "LotusBot threads running at once" });
    expect(cap).toHaveValue("3");
    fireEvent.change(cap, { target: { value: "5" } });
    await settle();
    expect(tauri.file).toEqual({ editorPreference: "cursor", lotusbot: { maxRunning: 5 } });
  });
});
