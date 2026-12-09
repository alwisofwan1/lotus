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
  getLotusBotProfile: vi.fn(async () => ({ text: "", bytes: 0, cap: 4096 })),
  saveLotusBotProfile: vi.fn(async (text: string) => ({ text, bytes: text.length, cap: 4096 })),
  getLotusBotMemory: vi.fn(async () => ({ notes: [], used: 0, cap: 8192 })),
  saveLotusBotNote: vi.fn(),
  deleteLotusBotNote: vi.fn(),
  onChatRailChange: () => () => {},
  listChatModels: vi.fn().mockResolvedValue([
    { value: "opus", displayName: "Opus 5.5", description: "", efforts: ["low", "high"] },
    { value: "haiku", displayName: "Haiku 5.5", description: "" },
  ]),
}));

vi.mock("../services/morning-summary", async (original) => ({
  ...(await original<typeof import("../services/morning-summary")>()),
  getMorningSummary: vi.fn(async () => null),
  saveMorningSummary: vi.fn(),
  runMorningSummaryNow: vi.fn(),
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

  it("marks the chosen avatar and previews the rail row with the name being typed", async () => {
    soul.saved = { soul: { name: "Xterm", avatar: "🦉", body: "" }, bytes: 0, cap: 4096 };
    render(<LotusBotSoulSection />);
    const owl = await screen.findByRole("radio", { name: "Avatar 🦉" });
    expect(owl).toBeChecked();
    expect(screen.getByRole("radio", { name: "Initial X" })).not.toBeChecked();
    const preview = screen.getByLabelText("Looks like this");
    expect(preview).toHaveTextContent("🦉Xterm");

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Jarvis" } });
    expect(preview).toHaveTextContent("🦉Jarvis");
  });

  it("fills an empty editor from a preset, marks it, says when it was edited, and saves only on leaving the field", async () => {
    render(<LotusBotSoulSection />);
    const editor = await screen.findByRole("textbox", { name: "Soul" });
    expect(screen.getByText("Empty: LotusBot speaks in its default way.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Casual" }));
    expect((editor as HTMLTextAreaElement).value).toMatch(/^Tone: relaxed/);
    expect(screen.getByRole("button", { name: "Casual" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Using Casual")).toBeInTheDocument();
    expect(soul.save).not.toHaveBeenCalled();

    fireEvent.change(editor, { target: { value: "Tone: relaxed. Call me Boss." } });
    expect(screen.getByRole("button", { name: "Casual" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Casual, edited")).toBeInTheDocument();
    fireEvent.blur(editor);
    await act(async () => {});
    expect(soul.save).toHaveBeenLastCalledWith({ name: "LotusBot", avatar: null, body: "Tone: relaxed. Call me Boss." });
    expect(screen.getByText(/Approvals are not part of the Soul/)).toBeInTheDocument();
  });

  it("asks before a preset replaces the user's own text", async () => {
    soul.saved = { soul: { name: "LotusBot", avatar: null, body: "Speak like a pirate." }, bytes: 20, cap: 4096 };
    render(<LotusBotSoulSection />);
    const editor = (await screen.findByRole("textbox", { name: "Soul" })) as HTMLTextAreaElement;
    expect(screen.getByText("Your own text")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Formal" }));
    expect(screen.getByText(/Replace your text with Formal\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(editor.value).toBe("Speak like a pirate.");

    fireEvent.click(screen.getByRole("button", { name: "Formal" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(editor.value).toMatch(/^Tone: formal/);
    expect(screen.getByText("Using Formal")).toBeInTheDocument();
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

describe("Settings › LotusBot › Memory size (#386)", () => {
  it("marks 8 KB as chosen by default and saves another size under lotusbot", async () => {
    render(<LotusBotSection />);
    const sizes = await screen.findByRole("group", { name: "Memory size" });
    expect(sizes.querySelector('[aria-pressed="true"]')).toHaveTextContent("8 KB");
    fireEvent.click(screen.getByRole("button", { name: "16 KB" }));
    await settle();
    expect(tauri.file).toEqual({ editorPreference: "cursor", lotusbot: { memoryCapKb: 16 } });
    fireEvent.click(screen.getByRole("button", { name: "8 KB" }));
    await settle();
    expect(tauri.file).toEqual({ editorPreference: "cursor", lotusbot: {} });
  });
});
