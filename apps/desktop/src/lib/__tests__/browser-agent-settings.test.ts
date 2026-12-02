import { describe, expect, it } from "vitest";
import { isLikelySite, normalizeSite } from "../browser-agent-settings";

describe("trusted site entries", () => {
  it("accepts hosts, ports, wildcards, localhost and IP addresses", () => {
    for (const site of ["staging.acme.dev", "www.youtube.com", "acme.dev:4000", "*.acme.dev", "localhost", "localhost:3000", "127.0.0.1", "10.0.0.2:8080", "devbox", "xn--bcher-kva.example"]) {
      expect(isLikelySite(site), site).toBe(true);
    }
  });

  it("refuses a file name or a broken host, which normalizeSite lets through", () => {
    expect(normalizeSite("page2.html")).toBe("page2.html");
    for (const site of ["page2.html", "index.php", "app.js", "-acme.dev", "acme..dev", "999.1.1.1", "acme.d3v"]) {
      expect(isLikelySite(site), site).toBe(false);
    }
  });
});
