import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  file: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock("@/lib/tauri-api", () => ({
  isTauri: () => false,
  getSettings: tauri.getSettings,
  saveSettings: tauri.saveSettings,
  getEditorAvailability: vi.fn().mockResolvedValue({ vscode: false, cursor: false, antigravity: false, antigravityApp: false }),
  getNlModelConfig: vi.fn().mockResolvedValue(null),
  setNlModelConfig: vi.fn(),
}));

import { LotusSettingsProvider } from "../lotus-settings-context";
import { SETTINGS_SAVE_DEBOUNCE_MS } from "../hooks/useSettingsFile";

class LocalStorageMock {
  private store: Record<string, string> = {};
  getItem(key: string) { return this.store[key] ?? null; }
  setItem(key: string, value: string) { this.store[key] = String(value); }
  removeItem(key: string) { delete this.store[key]; }
  clear() { this.store = {}; }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("localStorage", new LocalStorageMock());
  tauri.file = { browser: { agents: { can: "act", trustedSites: ["www.youtube.com", "page2.html"] } } };
  tauri.getSettings.mockReset().mockImplementation(async () => structuredClone(tauri.file));
  tauri.saveSettings.mockReset().mockImplementation(async (next: Record<string, unknown>) => { tauri.file = next; });
});

afterEach(() => {
  vi.useRealTimers();
});

async function openBrowser() {
  render(<LotusSettingsProvider><span /></LotusSettingsProvider>);
  fireEvent.keyDown(window, { key: ",", metaKey: true });
  fireEvent.click(screen.getByRole("tab", { name: /^Browser$/ }));
  await screen.findByText("Trusted sites");
  return screen.getByRole("dialog");
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));
const saved = () => (tauri.file.browser as { agents: { can: string; trustedSites: string[] } }).agents;

describe("Lotus Settings › Browser", () => {
  it("picks what agents can do from three choices, one checked", async () => {
    const dialog = await openBrowser();
    const group = within(dialog).getByRole("radiogroup", { name: "What agents can do" });
    expect(within(group).getByRole("radio", { name: "Read and act" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(group).getByRole("radio", { name: "Read" }));
    await settle();
    expect(saved().can).toBe("read");
  });

  it("says agents are off, and keeps the saved sites, when Nothing is picked", async () => {
    const dialog = await openBrowser();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Nothing" }));
    expect(await within(dialog).findByText(/Your sites stay saved/)).toBeInTheDocument();
    await settle();
    expect(saved()).toEqual({ can: "off", trustedSites: ["www.youtube.com", "page2.html"] });
  });

  it("refuses an address that is not a site, and says why", async () => {
    const dialog = await openBrowser();
    const field = within(dialog).getByRole("textbox", { name: "Add a trusted site" });
    fireEvent.change(field, { target: { value: "index.html" } });
    fireEvent.submit(field.closest("form")!);
    expect(within(dialog).getByText(/“index.html” is not a site address/)).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    await settle();
    expect(tauri.saveSettings).not.toHaveBeenCalled();
  });

  it("adds a site from its full address, and removes one", async () => {
    const dialog = await openBrowser();
    const field = within(dialog).getByRole("textbox", { name: "Add a trusted site" });
    fireEvent.change(field, { target: { value: "https://Staging.Acme.dev/login" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(field).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove www.youtube.com" }));
    field.blur();
    await settle();
    expect(saved().trustedSites).toEqual(["page2.html", "staging.acme.dev"]);
  });

  it("marks a saved entry that names no site, so it can be removed", async () => {
    const dialog = await openBrowser();
    const list = within(dialog).getByRole("list", { name: "Your trusted sites" });
    const bad = within(list).getByText("page2.html").closest("li")!;
    expect(bad).toHaveAttribute("data-tone", "danger");
    expect(within(list).getByText("www.youtube.com").closest("li")).not.toHaveAttribute("data-tone");
  });

  it("shows the sites that are always trusted as fixed entries", async () => {
    const dialog = await openBrowser();
    const fixed = within(dialog).getByRole("list", { name: "Always trusted" });
    expect(within(fixed).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["localhost", "127.0.0.1", "*.local", "Project files"]);
    expect(within(fixed).queryByRole("button")).toBeNull();
  });
});
