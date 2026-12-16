import { describe, expect, it } from "vitest";
import { RAIL_FOLDS_KEY, readRailFolds, toggleRailFold } from "../rail-folds";

function memoryStore(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[RAIL_FOLDS_KEY, initial]]);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    raw: () => data.get(RAIL_FOLDS_KEY),
  };
}

describe("rail folds", () => {
  it("reads nothing folded from an empty, broken or foreign value", () => {
    expect(readRailFolds(memoryStore()).size).toBe(0);
    expect(readRailFolds(memoryStore("{not json")).size).toBe(0);
    expect(readRailFolds(memoryStore('{"a":1}')).size).toBe(0);
    expect([...readRailFolds(memoryStore('["a", 3, null, "b"]'))]).toEqual(["a", "b"]);
  });

  it("folds, unfolds and writes the result back, so a reload sees the same folds", () => {
    const store = memoryStore();
    const folded = toggleRailFold(new Set(), "docs", store);
    expect(folded.has("docs")).toBe(true);
    expect([...readRailFolds(store)]).toEqual(["docs"]);
    const unfolded = toggleRailFold(folded, "docs", store);
    expect(unfolded.size).toBe(0);
    expect(store.raw()).toBe("[]");
  });

  it("keeps the newest 200 folds, so ids of deleted groups cannot pile up forever", () => {
    const store = memoryStore();
    const many = new Set(Array.from({ length: 200 }, (_, i) => `f${i}`));
    const next = toggleRailFold(many, "new", store);
    expect(next.size).toBe(200);
    expect(next.has("f0")).toBe(false);
    expect(next.has("new")).toBe(true);
  });

  it("still folds on screen when the store refuses the write", () => {
    const store = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(toggleRailFold(new Set(), "docs", store).has("docs")).toBe(true);
  });
});
