import { describe, it, expect } from "vitest";
import { lastTerminalLines, stripAnsi } from "../ansi.js";

describe("stripAnsi", () => {
  it("passes through plain text unchanged", () => {
    expect(stripAnsi("hello world")).toBe("hello world");
  });

  it("removes SGR color codes", () => {
    expect(stripAnsi("\x1B[32mgreen\x1B[0m")).toBe("green");
  });

  it("removes bold + reset sequences", () => {
    expect(stripAnsi("\x1B[1mbold\x1B[22m")).toBe("bold");
  });

  it("removes cursor movement sequences", () => {
    expect(stripAnsi("\x1B[2Jtext\x1B[H")).toBe("text");
  });

  it("removes hyperlink OSC sequences", () => {
    expect(stripAnsi("\x1B]8;;https://example.com\x1B\\link\x1B]8;;\x1B\\")).toBe("link");
  });

  it("handles empty string", () => {
    expect(stripAnsi("")).toBe("");
  });

  it("handles string with no escape sequences", () => {
    const plain = "line1\nline2\nline3";
    expect(stripAnsi(plain)).toBe(plain);
  });

  it("removes interleaved sequences", () => {
    expect(stripAnsi("a\x1B[31mb\x1B[0mc")).toBe("abc");
  });
});

describe("stripAnsi, short escapes a TUI sends", () => {
  it("removes keypad and cursor save/restore escapes (ESC = > 7 8)", () => {
    expect(stripAnsi("\x1B=a\x1B>b\x1B7c\x1B8")).toBe("abc");
  });
});

describe("lastTerminalLines", () => {
  it("gives the last readable lines of a stopped TUI, without escapes, controls or blank lines", () => {
    // Shape recorded 2026-11-29 from a killed claude cell on a standalone host.
    const raw = "~/acme \r\n\u276f \x1B=e\bexec claude --model haiku\x1B>\r\r\n\x1B7\x1B8\r Claude Code v2\r\n\r\n[Session ended: exit 143]\r\n";
    expect(lastTerminalLines(raw, 5)).toBe("~/acme\n\u276f exec claude --model haiku\nClaude Code v2");
  });

  it("keeps only the last [max] lines", () => {
    expect(lastTerminalLines("a\nb\nc\nd", 2)).toBe("c\nd");
  });
});
