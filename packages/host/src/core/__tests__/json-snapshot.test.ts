import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { jsonFileSnapshot } from "../json-snapshot.js";

describe("jsonFileSnapshot", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "lotus-json-snapshot-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads back what it saved", () => {
    const path = join(dir, "state.json");
    jsonFileSnapshot(path).save({ a: 1 });

    expect(jsonFileSnapshot(path).load()).toEqual({ a: 1 });
  });

  it("a missing file loads as nothing", () => {
    expect(jsonFileSnapshot(join(dir, "none.json")).load()).toBeUndefined();
  });

  it("a torn file loads as nothing rather than stopping the host", () => {
    const path = join(dir, "state.json");
    writeFileSync(path, "{\"a\":");

    expect(jsonFileSnapshot(path).load()).toBeUndefined();
  });
});
