import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { ClaudeModelCatalog, modelsFromLine, probeClaudeModels, type ClaudeModelRow } from "../claude-model-probe.js";

const INIT = JSON.stringify({
  type: "control_response",
  response: {
    subtype: "success",
    request_id: "lotus-models",
    response: {
      models: [
        { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)" },
        { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: ["low", "max"] },
        { value: "claude-haiku-4-5", displayName: "Haiku 4.5" },
        { displayName: "no value" },
      ],
    },
  },
});

describe("modelsFromLine", () => {
  it("reads the rows of an initialize success, skipping malformed ones", () => {
    expect(modelsFromLine(INIT)).toEqual([
      { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)" },
      { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: ["low", "max"] },
      { value: "claude-haiku-4-5", displayName: "Haiku 4.5" },
    ]);
  });

  it("ignores every other line", () => {
    expect(modelsFromLine('{"type":"system","subtype":"init"}')).toBeNull();
    expect(modelsFromLine('{"type":"control_response","response":{"subtype":"error"}}')).toBeNull();
    expect(modelsFromLine("control_response but not json")).toBeNull();
  });
});

describe("probeClaudeModels", () => {
  it("sends initialize and resolves with the answer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "claude-probe-"));
    const fake = join(dir, "claude");
    writeFileSync(fake, `#!/bin/sh\nread line\necho '{"type":"system"}'\necho '${INIT}'\nsleep 5\n`);
    chmodSync(fake, 0o755);
    const rows = await probeClaudeModels(fake, 5_000)(process.env);
    expect(rows.map((r) => r.value)).toEqual(["default", "opus", "claude-haiku-4-5"]);
  });

  it("rejects when the CLI exits without answering", async () => {
    await expect(probeClaudeModels("/usr/bin/true", 5_000)(process.env)).rejects.toThrow(/exited/);
  });
});

describe("ClaudeModelCatalog", () => {
  const rows: ClaudeModelRow[] = [{ value: "opus", displayName: "Opus 5.5" }];

  it("answers nothing first, then the list, and asks once per account", async () => {
    const probe = vi.fn(async () => rows);
    const catalog = new ClaudeModelCatalog(probe, {}, 60_000, () => 1_000_000);
    expect(catalog.get("/a")).toBeUndefined();
    expect(catalog.get("/a")).toBeUndefined();
    await catalog.settled("/a");
    expect(catalog.get("/a")).toEqual({ rows, asOf: 1000 });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(expect.objectContaining({ CLAUDE_CONFIG_DIR: "/a" }));
  });

  it("refreshes a stale list and keeps the old one on failure", async () => {
    let now = 1_000_000;
    const probe = vi.fn<() => Promise<ClaudeModelRow[]>>().mockResolvedValueOnce(rows).mockRejectedValue(new Error("offline"));
    const catalog = new ClaudeModelCatalog(probe, { HOME: "/h" }, 60_000, () => now);
    catalog.get(undefined);
    await catalog.settled(undefined);
    now += 120_000;
    expect(catalog.get(undefined)?.rows).toEqual(rows);
    await catalog.settled(undefined);
    expect(catalog.get(undefined)?.rows).toEqual(rows);
    expect(probe).toHaveBeenNthCalledWith(1, { HOME: "/h" });
  });
});
