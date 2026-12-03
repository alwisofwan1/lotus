/**
 * The Data tab's rules, free of React and Tauri (GLOSSARY: Data tab; mockups/chat-data-tab.html).
 */
import type { DataCell, DataColumn, TableInfo } from "../runtime/chat-data-client";

export const MASK = "••••••••";

const DB_EXTENSIONS = /\.(sqlite|sqlite3|db)$/i;
// A column whose name says it holds a secret. Matched on the name only: a secret in a column called
// `value` is shown, which is accepted (the data never leaves this Mac).
const SECRET_NAME = /pass(word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key|credential|salt/i;

export function isDatabasePath(path: string): boolean {
  return DB_EXTENSIONS.test(path);
}

export function isSecretColumn(name: string): boolean {
  return SECRET_NAME.test(name);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** "1,284", or "~1.2M" when Rust only estimated it. */
export function formatCount(count: number | null, approx: boolean): string {
  if (count === null) return "";
  if (!approx) return count.toLocaleString("en-US");
  if (count >= 1e6) return `~${(count / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  return `~${Math.round(count / 1e3)}k`;
}

/** The cell as the grid writes it. */
export function cellText(cell: DataCell): string {
  switch (cell.t) {
    case "null":
      return "NULL";
    case "int":
    case "real":
      return String(cell.v);
    case "text":
      return cell.v;
    case "blob":
      return `BLOB ${formatSize(cell.size)}`;
  }
}

/** A cell worth opening in the panel: long, cut, or JSON. */
export function isLongCell(cell: DataCell): boolean {
  if (cell.t !== "text") return false;
  return cell.cut || cell.v.length > 60 || /^\s*[[{]/.test(cell.v);
}

/** JSON pretty-printed, anything else as it is. */
export function prettyText(text: string): { text: string; json: boolean } {
  const trimmed = text.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true };
    } catch {
      // Not JSON after all.
    }
  }
  return { text, json: false };
}

/** Tables whose row count moved since the last read; a new table counts as moved. */
export function changedTables(before: readonly TableInfo[] | null, after: readonly TableInfo[]): Set<string> {
  if (!before) return new Set();
  const old = new Map(before.map((t) => [t.name, t.count]));
  return new Set(after.filter((t) => !old.has(t.name) || old.get(t.name) !== t.count).map((t) => t.name));
}

/** "+3" or "−2" next to a table's count, or "" when nothing changed. */
export function countDelta(before: TableInfo | undefined, after: TableInfo): string {
  if (!before || before.count === null || after.count === null || before.approx || after.approx) return "";
  const d = after.count - before.count;
  return d > 0 ? `+${d}` : d < 0 ? `−${-d}` : "";
}

/**
 * Whether a change on disk may redraw the grid now. Not while the person reads: scrolled down, or
 * with rows picked or a cell open. Then the "N new rows · Show" chip waits for them.
 */
export function mayRefreshGrid(view: { scrollTop: number; picked: number; cellOpen: boolean }): boolean {
  return view.scrollTop <= 4 && view.picked === 0 && !view.cellOpen;
}

/** The chip's words, from the table's count before and after. */
export function newRowsLabel(before: number | null, after: number | null): string {
  if (before === null || after === null || after === before) return "Table changed";
  const d = after - before;
  return d > 0 ? `${d} new ${d === 1 ? "row" : "rows"}` : `${-d} ${d === -1 ? "row" : "rows"} removed`;
}

/** A Changes path (repository-relative) as a Data tab path (folder-relative), if it is a database. */
export function dataPathOfChange(changePath: string, prefix: string): string | null {
  if (!isDatabasePath(changePath)) return null;
  return prefix && changePath.startsWith(prefix) ? changePath.slice(prefix.length) : changePath;
}

const QUOTE_CELL_CAP = 80;

/**
 * Picked rows as the text of a quote for the composer. Secret columns stay masked: the agent gets
 * the same view the person had, never more.
 */
export function rowsQuote(input: { db: string; table: string | null; columns: readonly DataColumn[]; rows: readonly DataCell[][] }): string {
  const { db, table, columns, rows } = input;
  const secret = columns.map((c) => isSecretColumn(c.name));
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const head = `| ${columns.map((c) => esc(c.name)).join(" | ")} |`;
  const rule = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map(
    (row) =>
      `| ${row
        .map((cell, i) => {
          if (secret[i] && cell.t !== "null") return MASK;
          const text = cellText(cell);
          return esc(text.length > QUOTE_CELL_CAP ? `${text.slice(0, QUOTE_CELL_CAP)}…` : text);
        })
        .join(" | ")} |`,
  );
  const where = table ? `\`${table}\` in \`${db}\`` : `a query on \`${db}\``;
  return [`${rows.length} ${rows.length === 1 ? "row" : "rows"} from ${where}:`, "", head, rule, ...body].join("\n");
}
