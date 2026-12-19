import { afterEach, describe, expect, it } from "vitest";
import { isTauri } from "../runtime";

type Win = Record<string, unknown>;

function setInternals(value: unknown) {
  (window as unknown as Win).__TAURI_INTERNALS__ = value;
}

afterEach(() => {
  delete (window as unknown as Win).__TAURI_INTERNALS__;
});

describe("isTauri", () => {
  it("is false without the IPC bridge", () => {
    expect(isTauri()).toBe(false);
  });

  it("is true in the main webview and in extra app windows", () => {
    setInternals({ metadata: { currentWebview: { label: "main" } } });
    expect(isTauri()).toBe(true);
    setInternals({ metadata: { currentWebview: { label: "window-abc123" } } });
    expect(isTauri()).toBe(true);
  });

  it("is false when Lotus's UI is a page inside a Preview or Canvas browser", () => {
    setInternals({ metadata: { currentWebview: { label: "lotus-browser-embed-main" } } });
    expect(isTauri()).toBe(false);
    setInternals({ metadata: { currentWebview: { label: "canvas-browser-node-1" } } });
    expect(isTauri()).toBe(false);
  });

  it("stays true when the bridge reports no label", () => {
    setInternals({});
    expect(isTauri()).toBe(true);
  });
});
