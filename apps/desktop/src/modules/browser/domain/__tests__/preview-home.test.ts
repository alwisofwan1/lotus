import { describe, expect, it } from "vitest";
import { awayFromHome } from "../preview";

describe("awayFromHome", () => {
  it("is false on the home page, whatever its slash, query or hash", () => {
    expect(awayFromHome("http://localhost:3000/", "http://localhost:3000")).toBe(false);
    expect(awayFromHome("http://localhost:3000/?tab=2#top", "http://localhost:3000/")).toBe(false);
  });

  it("is true on another path or host", () => {
    expect(awayFromHome("http://localhost:3000/settings", "http://localhost:3000/")).toBe(true);
    expect(awayFromHome("https://example.com/", "http://localhost:3000/")).toBe(true);
  });

  it("is false while either is unknown", () => {
    expect(awayFromHome(null, "http://localhost:3000/")).toBe(false);
    expect(awayFromHome("http://localhost:3000/", null)).toBe(false);
    expect(awayFromHome("not a url", "http://localhost:3000/")).toBe(false);
  });
});
