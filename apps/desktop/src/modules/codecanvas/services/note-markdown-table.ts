/**
 * GFM pipe tables for the note codec (note-markdown-codec.ts).
 *
 * Markdown shape: a header row, a `| --- |` separator, then body rows. Column widths and column
 * alignment are NOT persisted — the note's Markdown stays plain. A `|` inside a cell is written as
 * `\|`. A cell holds one line: several blocks inside one cell are joined with a space.
 *
 * Lossy on purpose (GFM has no syntax for it): a table whose header row was toggled off still
 * writes its first row as the header row, so it comes back with a header row on the next load.
 */

type JsonNode = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: JsonNode[] };

const SEPARATOR_CELL = /^\s*:?-+:?\s*$/;

/** Splits one table line into raw cell sources. `\|` stays escaped here; `\\` is kept as a pair. */
function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "\\" && i + 1 < body.length) {
      current += ch + body[i + 1];
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  // A trailing pipe closes the last cell; text after the last pipe is one more cell.
  if (current.trim() || !line.trim().endsWith("|")) cells.push(current);
  return cells.map((cell) => cell.trim());
}

/** `\|` → `|`, leaving every other escape (`\\`, `\*`) for the inline pass to resolve. */
function unescapePipes(cell: string): string {
  let out = "";
  for (let i = 0; i < cell.length; i += 1) {
    if (cell[i] === "\\" && i + 1 < cell.length) {
      out += cell[i + 1] === "|" ? "|" : cell[i] + cell[i + 1];
      i += 1;
      continue;
    }
    out += cell[i];
  }
  return out;
}

function isTableLine(line: string | undefined): boolean {
  return typeof line === "string" && line.trim().startsWith("|");
}

function isSeparatorLine(line: string | undefined): boolean {
  if (!isTableLine(line)) return false;
  const cells = splitRow(line as string);
  return cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell));
}

/** True when `lines[index]` opens a pipe table: a `|` row followed directly by a separator row. */
export function isTableStart(lines: string[], index: number): boolean {
  return isTableLine(lines[index]) && isSeparatorLine(lines[index + 1]);
}

/**
 * Reads the table that starts at `index` and returns its HTML plus the index of its last line.
 * `inline` renders one cell's Markdown (bold/italic/escapes), the same pass paragraphs use.
 */
export function parseTableAt(lines: string[], index: number, inline: (text: string) => string): { html: string; end: number } {
  const header = splitRow(lines[index]);
  const width = header.length;
  const rows: string[][] = [header];
  let end = index + 1;
  for (let i = index + 2; i < lines.length && isTableLine(lines[i]); i += 1) {
    rows.push(splitRow(lines[i]));
    end = i;
  }
  const html = rows.map((cells, rowIndex) => {
    const tag = rowIndex === 0 ? "th" : "td";
    const padded = Array.from({ length: width }, (_, col) => cells[col] ?? "");
    return `<tr>${padded.map((cell) => `<${tag}><p>${inline(unescapePipes(cell))}</p></${tag}>`).join("")}</tr>`;
  }).join("");
  return { html: `<table><tbody>${html}</tbody></table>`, end };
}

/** Escapes `|` so a cell's text cannot end the cell early. Runs AFTER the inline escaping. */
export function escapeCell(markdown: string): string {
  return markdown.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
}

/** Writes a grid of already-inline-encoded cells as a GFM table. Row 0 is the header row. */
export function gridToMarkdown(grid: string[][]): string {
  const width = Math.max(0, ...grid.map((row) => row.length));
  if (!width) return "";
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => escapeCell(cells[i] ?? "")).join(" | ")} |`;
  const separator = `| ${Array.from({ length: width }, () => "---").join(" | ")} |`;
  return [line(grid[0]), separator, ...grid.slice(1).map(line)].join("\n");
}

/** The inline-text pieces of a cell's blocks, flattening nested lists (one Markdown line per cell). */
function blockTexts(node: JsonNode, textOf: (node: JsonNode) => string): string[] {
  const children = node.content ?? [];
  if (!children.length) return [];
  if (children.some((child) => child.type === "text" || child.type === "hardBreak")) return [textOf(node)];
  return children.flatMap((child) => blockTexts(child, textOf));
}

/** Tiptap `table` JSON → GFM table. `textOf` is the codec's inline encoder for one block. */
export function tableJsonToMarkdown(table: JsonNode, textOf: (node: JsonNode) => string): string {
  const grid = (table.content ?? []).map((row) => (row.content ?? []).flatMap((cell) => {
    const text = blockTexts(cell, textOf).map((part) => part.trim()).filter(Boolean).join(" ");
    const span = Math.max(1, Number(cell.attrs?.colspan ?? 1) || 1);
    return [text, ...Array.from({ length: span - 1 }, () => "")];
  }));
  return gridToMarkdown(grid);
}
