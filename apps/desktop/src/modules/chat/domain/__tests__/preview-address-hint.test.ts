import { describe, expect, it } from "vitest";
import { addressHint } from "../preview";

describe("addressHint", () => {
  it("drops the scheme, www. and a trailing slash, and keeps the path and query", () => {
    expect(addressHint("http://localhost:3000/")).toBe("localhost:3000");
    expect(addressHint("https://www.example.com/settings/billing/?tab=2")).toBe("example.com/settings/billing?tab=2");
  });

  it("shows a file under its folder", () => {
    expect(addressHint("file:///work/acme-web/out/index.html", "/work/acme-web/")).toBe("out/index.html");
    expect(addressHint("file:///tmp/a%20b.html")).toBe("/tmp/a b.html");
  });

  it("leaves what it cannot read", () => {
    expect(addressHint("not a url")).toBe("not a url");
  });
});
