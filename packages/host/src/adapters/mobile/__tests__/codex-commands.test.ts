import { describe, expect, it } from "vitest";

import { defaultCommandsFor } from "../command-routes.js";
import { CODEX_BUILT_INS } from "../codex-commands.js";

describe("CODEX_BUILT_INS", () => {
  it("lists Codex's own commands as built-ins, each once", () => {
    const names = CODEX_BUILT_INS.map((c) => c.name);
    expect(names).toContain("compact");
    expect(names).toContain("review");
    expect(new Set(names).size).toBe(names.length);
    expect(CODEX_BUILT_INS.every((c) => c.source === "built-in" && c.description.length > 0)).toBe(true);
  });

  it("leaves out what makes no sense from a phone", () => {
    const names = CODEX_BUILT_INS.map((c) => c.name);
    for (const gone of ["exit", "logout", "vim", "keymap", "theme", "ide", "delete"]) expect(names).not.toContain(gone);
  });

  it("is what a codex cell gets", () => {
    expect(defaultCommandsFor({ paneId: "p", agentType: "codex" } as never)).toEqual([...CODEX_BUILT_INS]);
  });
});
