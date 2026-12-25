import { describe, expect, it } from "vitest";

import { addressOf } from "../preview";
import { commandItems, looksLikeAddress, viewportItemLabel, webSearchUrl, type CommandContext } from "../command-bar";

const open: CommandContext = { here: "http://localhost:3000/", home: "http://localhost:3000/", away: false, mode: "auto" };
const kinds = (typed: string, context: CommandContext = open) => commandItems(typed, context, addressOf).map((item) => item.kind);

describe("looksLikeAddress", () => {
  it("knows hosts, local servers, IPs and full URLs", () => {
    for (const value of ["example.com", "acme.dev/settings", "localhost:3000", "192.168.1.4:8080/x", "https://a.test", "file:///tmp/a.html"]) {
      expect(looksLikeAddress(value)).toBe(true);
    }
  });

  it("knows a file, also one with spaces in its name", () => {
    for (const value of ["/Users/dev/my site/a.html", "~/a.html", "file:///tmp/my page.html"]) {
      expect(looksLikeAddress(value)).toBe(true);
      expect(kinds(value)[0]).toBe("go");
    }
    expect(looksLikeAddress("/")).toBe(false);
  });

  it("treats words and sentences as a search", () => {
    for (const value of ["", "react hooks", "acme", "what is 2.5", "node.js docs"]) {
      expect(looksLikeAddress(value)).toBe(false);
    }
  });
});

describe("commandItems", () => {
  it("goes first for an address, then searches, then finds on the page", () => {
    expect(kinds("example.com")).toEqual(["go", "search", "find", "viewport"]);
    expect(commandItems("example.com", open, addressOf)[0]).toEqual({ id: "go", kind: "go", url: "https://example.com" });
  });

  it("searches first for words; one word may also be a host, a sentence never", () => {
    expect(kinds("acme")).toEqual(["search", "go", "find", "viewport"]);
    expect(kinds("react hooks")).toEqual(["search", "find", "viewport"]);
    expect(commandItems("react hooks", open, addressOf)[0]).toMatchObject({ kind: "search", url: webSearchUrl("react hooks") });
  });

  it("offers nothing while the address is unchanged, so a click alone opens no list", () => {
    expect(kinds("http://localhost:3000/")).toEqual([]);
    expect(kinds("  ")).toEqual([]);
  });

  it("offers Home only away from it, and the viewport that is not on", () => {
    const away = { ...open, here: "http://localhost:3000/settings", away: true, mode: "mobile" as const };
    expect(commandItems("docs", away, addressOf).slice(-2)).toEqual([
      { id: "home", kind: "home", url: "http://localhost:3000/" },
      { id: "viewport", kind: "viewport", mode: "auto" },
    ]);
  });

  it("has nothing for the page when no page is open", () => {
    expect(kinds("example.com", { here: null, home: null, away: false, mode: "auto" })).toEqual(["go", "search"]);
  });
});

describe("viewportItemLabel", () => {
  it("names the size", () => {
    expect(viewportItemLabel("mobile")).toBe("View as Mobile · 390 × 844");
    expect(viewportItemLabel("auto")).toBe("Back to Auto");
  });
});
