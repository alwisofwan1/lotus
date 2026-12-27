import { afterEach, describe, expect, it, vi } from "vitest";
import { askUser } from "../ask-user";

/** The Tauri dialog plugin's `window.confirm`: a Promise, whatever lib.dom says. */
const answer = (value: Promise<boolean>) =>
  vi.spyOn(window, "confirm").mockReturnValue(value as unknown as boolean);

afterEach(() => vi.restoreAllMocks());

describe("askUser", () => {
  it("waits for Tauri's async answer", async () => {
    answer(Promise.resolve(false));
    expect(await askUser("Sure?")).toBe(false);
    answer(Promise.resolve(true));
    expect(await askUser("Sure?")).toBe(true);
  });

  it("takes a dialog that failed to open as no", async () => {
    answer(Promise.reject(new Error("not allowed")));
    expect(await askUser("Sure?")).toBe(false);
  });
});
