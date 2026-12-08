import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  file: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock("@/lib/tauri-api", () => ({ isTauri: () => false, getSettings: tauri.getSettings, saveSettings: tauri.saveSettings }));
const soul = vi.hoisted(() => ({
  saved: { soul: { name: "LotusBot", avatar: null as string | null, body: "" }, bytes: 0, cap: 4096 },
  save: vi.fn(),
}));

vi.mock("@/modules/chat/runtime/chat-runtime-client", () => ({
  getLotusBotSoul: vi.fn(async () => structuredClone(soul.saved)),
  saveLotusBotSoul: (next: unknown) => soul.save(next),
  listChatModels: vi.fn().mockResolvedValue([
    { value: "opus", displayName: "Opus 5.5", description: "", efforts: ["low", "high"] },
    { value: "haiku", displayName: "Haiku 5.5", description: "" },
  ]),
}));

import { SETTINGS_SAVE_DEBOUNCE_MS } from "../hooks/useSettingsFile";
import { LotusBotSection } from "../sections/LotusBotSection";
import { LotusBotSoulSection } from "../sections/LotusBotSoulSection";

beforeEach(() => {
  soul.saved = { soul: { name: "LotusBot", avatar: null, body: "" }, bytes: 0, cap: 4096 };
  soul.save.mockReset().mockImplementation(async (next: { name: string; avatar: string | null; body: string }) => {
    soul.saved = { soul: { ...next, name: next.name.trim() }, bytes: new TextEncoder().encode(next.body).length, cap: 4096 };
    return structuredClone(soul.saved);
  });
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

describe("Settings › LotusBot › Soul (#383)", () => {
  it("starts as LotusBot with its initial, and saves a new name and an emoji", async () => {
    render(<LotusBotSoulSection />);
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("LotusBot");
    expect(screen.getByRole("radio", { name: "Initial L" })).toBeChecked();

    fireEvent.change(name, { target: { value: "Jarvis" } });
    fireEvent.blur(name);
    await act(async () => {});
    expect(soul.save).toHaveBeenLastCalledWith({ name: "Jarvis", avatar: null, body: "" });

    fireEvent.click(screen.getByRole("radio", { name: "Avatar 🦉" }));
    await act(async () => {});
    expect(soul.save).toHaveBeenLastCalledWith({ name: "Jarvis", avatar: "🦉", body: "" });
    fireEvent.click(screen.getByRole("radio", { name: "Initial J" }));
    await act(async () => {});
    expect(soul.save).toHaveBeenLastCalledWith({ name: "Jarvis", avatar: null, body: "" });
  });

  it("fills the editor from a preset, keeps edits, and saves only on leaving the field", async () => {
    render(<LotusBotSoulSection />);
    const editor = await screen.findByRole("textbox", { name: "Soul" });
    fireEvent.click(screen.getByRole("button", { name: "Casual" }));
    expect((editor as HTMLTextAreaElement).value).toMatch(/^Tone: relaxed/);
    expect(soul.save).not.toHaveBeenCalled();

    fireEvent.change(editor, { target: { value: "Tone: relaxed. Call me Boss." } });
    fireEvent.blur(editor);
    await act(async () => {});
    expect(soul.save).toHaveBeenLastCalledWith({ name: "LotusBot", avatar: null, body: "Tone: relaxed. Call me Boss." });
    expect(screen.getByText(/Approvals are not part of the Soul/)).toBeInTheDocument();
  });

  it("warns when the Soul is over the cap, and shows a refused save", async () => {
    soul.saved = { soul: { name: "LotusBot", avatar: null, body: "x".repeat(5000) }, bytes: 5000, cap: 4096 };
    render(<LotusBotSoulSection />);
    expect(await screen.findByText("4.9 / 4 KB")).toBeInTheDocument();
    expect(screen.getByText(/only the first 4 KB/)).toBeInTheDocument();

    soul.save.mockRejectedValueOnce("The name cannot be empty.");
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.blur(name);
    expect(await screen.findByRole("alert")).toHaveTextContent("The name cannot be empty.");
  });
});
