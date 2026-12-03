import { describe, expect, it } from "vitest";
import type { TableInfo } from "../../runtime/chat-data-client";
import {
  MASK,
  cellText,
  changedTables,
  countDelta,
  dataPathOfChange,
  formatCount,
  isDatabasePath,
  isLongCell,
  isSecretColumn,
  mayRefreshGrid,
  newRowsLabel,
  prettyText,
  rowsQuote,
} from "../data";

const t = (name: string, count: number | null, approx = false): TableInfo => ({ name, kind: "table", count, approx });

describe("Data tab rules", () => {
  it("knows a database file by its extension", () => {
    expect(isDatabasePath("prisma/dev.db")).toBe(true);
    expect(isDatabasePath("data/cache.SQLITE3")).toBe(true);
    expect(isDatabasePath("dev.db-wal")).toBe(false);
    expect(isDatabasePath("src/db.ts")).toBe(false);
  });

  it("masks columns whose name says secret", () => {
    for (const name of ["password", "password_hash", "api_key", "apiKey", "refresh_token", "client_secret", "salt", "pwd"]) {
      expect(isSecretColumn(name), name).toBe(true);
    }
    for (const name of ["email", "status", "total", "value"]) expect(isSecretColumn(name), name).toBe(false);
  });

  it("writes counts exactly, and estimates with a tilde", () => {
    expect(formatCount(1284, false)).toBe("1,284");
    expect(formatCount(1_200_000, true)).toBe("~1.2M");
    expect(formatCount(2_000_000, true)).toBe("~2M");
    expect(formatCount(150_000, true)).toBe("~150k");
    expect(formatCount(null, false)).toBe("");
  });

  it("writes cells as the grid shows them", () => {
    expect(cellText({ t: "null" })).toBe("NULL");
    expect(cellText({ t: "blob", size: 2355 })).toBe("BLOB 2.3 KB");
    expect(cellText({ t: "real", v: 42.5 })).toBe("42.5");
    expect(isLongCell({ t: "text", v: '{"a":1}', cut: false })).toBe(true);
    expect(isLongCell({ t: "text", v: "paid", cut: false })).toBe(false);
    expect(isLongCell({ t: "text", v: "x", cut: true })).toBe(true);
  });

  it("pretty-prints JSON and leaves other text alone", () => {
    expect(prettyText('{"a":[1]}')).toEqual({ text: '{\n  "a": [\n    1\n  ]\n}', json: true });
    expect(prettyText("{not json")).toEqual({ text: "{not json", json: false });
  });

  it("marks tables whose count moved, and new ones", () => {
    expect(changedTables(null, [t("a", 1)])).toEqual(new Set());
    expect(changedTables([t("a", 1), t("b", 2)], [t("a", 4), t("b", 2), t("c", 0)])).toEqual(new Set(["a", "c"]));
    expect(countDelta(t("a", 1), t("a", 4))).toBe("+3");
    expect(countDelta(t("a", 4), t("a", 2))).toBe("−2");
    expect(countDelta(t("a", 1, true), t("a", 4, true))).toBe("");
  });

  it("does not redraw under a reader", () => {
    expect(mayRefreshGrid({ scrollTop: 0, picked: 0, cellOpen: false })).toBe(true);
    expect(mayRefreshGrid({ scrollTop: 300, picked: 0, cellOpen: false })).toBe(false);
    expect(mayRefreshGrid({ scrollTop: 0, picked: 2, cellOpen: false })).toBe(false);
    expect(mayRefreshGrid({ scrollTop: 0, picked: 0, cellOpen: true })).toBe(false);
    expect(newRowsLabel(10, 13)).toBe("3 new rows");
    expect(newRowsLabel(10, 11)).toBe("1 new row");
    expect(newRowsLabel(10, 8)).toBe("2 rows removed");
    expect(newRowsLabel(10, 10)).toBe("Table changed");
  });

  it("turns a Changes path into a Data path only for a database", () => {
    expect(dataPathOfChange("app/prisma/dev.db", "app/")).toBe("prisma/dev.db");
    expect(dataPathOfChange("prisma/dev.db", "")).toBe("prisma/dev.db");
    expect(dataPathOfChange("app/src/x.ts", "app/")).toBeNull();
  });

  it("quotes picked rows with secrets still masked", () => {
    const text = rowsQuote({
      db: "prisma/dev.db",
      table: "users",
      columns: [
        { name: "id", declType: "INTEGER" },
        { name: "email", declType: "TEXT" },
        { name: "api_key", declType: "TEXT" },
      ],
      rows: [
        [{ t: "int", v: 2 }, { t: "text", v: "qa@example.com", cut: false }, { t: "text", v: "sk_test_9f2c", cut: false }],
        [{ t: "int", v: 3 }, { t: "text", v: "a|b", cut: false }, { t: "null" }],
      ],
    });
    expect(text).toBe(
      [
        "2 rows from `users` in `prisma/dev.db`:",
        "",
        "| id | email | api_key |",
        "| --- | --- | --- |",
        `| 2 | qa@example.com | ${MASK} |`,
        "| 3 | a\\|b | NULL |",
      ].join("\n"),
    );
    expect(text).not.toContain("sk_test");
  });
});
