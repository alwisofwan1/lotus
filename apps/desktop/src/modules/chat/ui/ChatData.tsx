"use client";

/**
 * The Data tab (GLOSSARY: Data tab): a SQLite database from the chat's folder, read-only, beside
 * the chat. Design and decisions: mockups/chat-data-tab.html. Every read goes through Rust, which
 * resolves the path against the thread's own folder (src-tauri/src/chat_data.rs).
 */
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from "lucide-react";

import "@/styles/chat-data.css";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import {
  MASK,
  cellText,
  countDelta,
  formatCount,
  formatSize,
  isLongCell,
  isSecretColumn,
  prettyText,
  rowsQuote,
} from "../domain/data";
import type { DataPlace } from "../domain/workbench";
import { pickChatDatabase, type DataCell, type DataRows, type DbFile } from "../runtime/chat-data-client";
import { useChatData } from "../view-model/useChatData";

interface ChatDataProps {
  threadId: string;
  shown: boolean;
  files: DbFile[];
  place: DataPlace | null;
  onPlace: (place: DataPlace) => void;
  onPicked: (file: DbFile) => void;
  /** Picked rows, as quote text, go to the composer. */
  onAsk: (text: string) => void;
}

export function ChatData({ threadId, shown, files, place, onPlace, onPicked, onAsk }: ChatDataProps) {
  const path = files.some((f) => f.path === place?.path) ? place!.path : (files[0]?.path ?? null);
  const file = files.find((f) => f.path === path) ?? null;
  const [pickError, setPickError] = useState<string | null>(null);

  const open = async () => {
    setPickError(null);
    try {
      const chosen = await pickChatDatabase(threadId);
      if (!chosen) return;
      onPicked(chosen);
      onPlace({ path: chosen.path, table: null });
    } catch (e) {
      setPickError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!path) {
    return (
      <div className="chat-data">
        <div className="chat-data-empty">
          <div>
            <b>No SQLite database in this folder</b>
            <button type="button" className="chat-data-link" onClick={open}>
              Open file…
            </button>
            {pickError && <p className="chat-data-error">{pickError}</p>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <DataView
      key={path}
      threadId={threadId}
      shown={shown}
      files={files}
      file={file!}
      table={place?.path === path ? place.table : null}
      onPlace={onPlace}
      onOpenFile={open}
      pickError={pickError}
      onAsk={onAsk}
    />
  );
}

function DataView({
  threadId,
  shown,
  files,
  file,
  table: wanted,
  onPlace,
  onOpenFile,
  pickError,
  onAsk,
}: {
  threadId: string;
  shown: boolean;
  files: DbFile[];
  file: DbFile;
  table: string | null;
  onPlace: (place: DataPlace) => void;
  onOpenFile: () => void;
  pickError: string | null;
  onAsk: (text: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [cell, setCell] = useState<{ column: string; row: number; text: string } | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ rows: DataRows; sql: string } | null>(null);
  const view = useCallback(
    () => ({ scrollTop: grid.current?.scrollTop ?? 0, picked: picked.size, cellOpen: cell !== null }),
    [picked.size, cell],
  );
  const data = useChatData({ threadId, path: file.path, table: wanted, shown, onPlace, view });
  const shownRows = result?.rows ?? data.rows;

  const choose = (table: string) => {
    setResult(null);
    setPicked(new Set());
    setCell(null);
    data.clearError();
    onPlace({ path: file.path, table });
  };

  const before = useMemo(() => new Map((data.before ?? []).map((t) => [t.name, t])), [data.before]);
  const current = data.tables?.find((t) => t.name === data.table);

  return (
    <div className="chat-data">
      <div className="chat-data-bar">
        <label className="chat-data-db">
          <span className="chat-data-sr">Database</span>
          <select
            value={file.path}
            onChange={(e) => {
              setResult(null);
              onPlace({ path: e.target.value, table: null });
            }}
          >
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.path}
              </option>
            ))}
          </select>
          <ChevronDown size={12} aria-hidden />
        </label>
        <span>{formatSize(file.size)}</span>
        {data.live !== "off" && (
          <span className="chat-data-live" data-state={data.live} title="Lotus reads the file again when it changes">
            <span className="chat-data-dot" aria-hidden />
            {data.live === "busy" ? "Busy, trying again" : "Live"}
          </span>
        )}
        <span className="chat-data-sp" />
        <span className="chat-data-ro" title="The Data tab never writes to the database">
          read-only
        </span>
        <button type="button" className="chat-data-link" onClick={onOpenFile}>
          Open file…
        </button>
      </div>
      {pickError && <p className="chat-data-banner" data-tone="error">{pickError}</p>}
      {data.notice && (
        <p className="chat-data-banner">
          <span>{data.notice}</span>
          <button type="button" className="chat-data-link" onClick={data.dismissNotice}>
            OK
          </button>
        </p>
      )}
      {data.live === "busy" && <p className="chat-data-banner">Another program holds this database. Lotus reads it when it is free.</p>}

      <div className="chat-data-body">
        <nav className="chat-data-tables" aria-label="Tables">
          {data.tables && (
            <div className="chat-data-cap">
              {data.tables.length} {data.tables.length === 1 ? "table" : "tables"}
            </div>
          )}
          {data.tables?.map((t) => (
            <button
              key={t.name}
              type="button"
              className="chat-data-table"
              aria-current={t.name === data.table && !result ? "true" : undefined}
              data-changed={data.changed.has(t.name) || undefined}
              data-kind={t.kind}
              onClick={() => choose(t.name)}
              title={t.kind === "view" ? `${t.name} (view)` : t.name}
            >
              <span className="chat-data-table-name">{t.name}</span>
              <span className="chat-data-table-count">
                {formatCount(t.count, t.approx)} {countDelta(before.get(t.name), t)}
              </span>
            </button>
          ))}
        </nav>

        <div className="chat-data-main">
          <div className="chat-data-head">
            {result ? (
              <>
                <b>Query result</b>
                <span>
                  {result.rows.rows.length}
                  {result.rows.more ? "+" : ""} rows · {result.rows.ms} ms
                </span>
                <span className="chat-data-sp" />
                <button type="button" className="chat-data-link" onClick={() => setResult(null)}>
                  Back to {data.table ?? "table"}
                </button>
              </>
            ) : (
              <>
                <b>{data.table}</b>
                {current && current.count !== null && <span>{formatCount(current.count, current.approx)} rows</span>}
                <span className="chat-data-sp" />
                <input
                  className="chat-data-filter"
                  type="search"
                  placeholder="Filter rows"
                  aria-label="Filter rows"
                  value={data.filter}
                  onChange={(e) => data.setFilter(e.target.value)}
                />
              </>
            )}
          </div>

          <div className="chat-data-gridwrap">
            {data.pending && !result && (
              <button type="button" className="chat-data-chip" onClick={() => {
                grid.current?.scrollTo({ top: 0 });
                setPicked(new Set());
                data.showPending();
              }}>
                <b>{data.pending}</b> · Show
              </button>
            )}
            <div className="chat-data-grid" ref={grid}>
              {data.error ? (
                <p className="chat-data-error" role="alert">
                  {data.error}
                </p>
              ) : !shownRows ? (
                <p className="chat-data-quiet">Reading…</p>
              ) : (
                <Grid
                  rows={shownRows}
                  sort={result ? null : data.sort}
                  onSort={result ? undefined : data.toggleSort}
                  picked={picked}
                  onPick={(i, on) =>
                    setPicked((s) => {
                      const next = new Set(s);
                      if (on) next.add(i);
                      else next.delete(i);
                      return next;
                    })
                  }
                  revealed={revealed}
                  onReveal={(key) => setRevealed((s) => new Set(s).add(key))}
                  onOpenCell={(column, row, text) => setCell({ column, row, text })}
                />
              )}
              {!result && data.rows?.more && (
                <div className="chat-data-more">
                  <button type="button" className="chat-data-link" onClick={data.loadMore} disabled={data.loadingMore}>
                    {data.loadingMore ? "Loading…" : "Load 1,000 more"}
                  </button>
                </div>
              )}
            </div>
            {cell && <CellPanel cell={cell} onClose={() => setCell(null)} />}
          </div>

          {picked.size > 0 && shownRows && (
            <div className="chat-data-selbar">
              <span>
                {picked.size} {picked.size === 1 ? "row" : "rows"} picked
              </span>
              <button type="button" className="chat-data-link" onClick={() => setPicked(new Set())}>
                Clear
              </button>
              <span className="chat-data-sp" />
              <button
                type="button"
                className="chat-data-ask"
                onClick={() => {
                  const rows = [...picked].sort((a, b) => a - b).map((i) => shownRows.rows[i]).filter(Boolean);
                  onAsk(rowsQuote({ db: file.path, table: result ? null : data.table, columns: shownRows.columns, rows }));
                  setPicked(new Set());
                }}
              >
                Ask agent
              </button>
            </div>
          )}

          <QueryBox
            onRun={async (sql) => {
              const out = await data.query(sql);
              if ("rows" in out) {
                setPicked(new Set());
                setCell(null);
                setResult({ rows: out.rows, sql });
                return null;
              }
              return out.error;
            }}
          />
        </div>
      </div>
    </div>
  );
}

function Grid({
  rows,
  sort,
  onSort,
  picked,
  onPick,
  revealed,
  onReveal,
  onOpenCell,
}: {
  rows: DataRows;
  sort: { column: string; desc: boolean } | null;
  onSort?: (column: string) => void;
  picked: Set<number>;
  onPick: (row: number, on: boolean) => void;
  revealed: Set<string>;
  onReveal: (key: string) => void;
  onOpenCell: (column: string, row: number, text: string) => void;
}) {
  const secret = rows.columns.map((c) => isSecretColumn(c.name));
  if (rows.rows.length === 0) return <p className="chat-data-quiet">No rows.</p>;
  return (
    <table className="chat-data-table-grid">
      <thead>
        <tr>
          <th className="chat-data-cb" aria-label="Pick" />
          {rows.columns.map((c) => {
            const on = sort?.column === c.name;
            return (
              <th key={c.name} aria-sort={on ? (sort!.desc ? "descending" : "ascending") : undefined}>
                {onSort ? (
                  <button type="button" onClick={() => onSort(c.name)} title={`Sort by ${c.name}`}>
                    {c.name}
                    {c.declType && <small>{c.declType}</small>}
                    {on && (sort!.desc ? <ArrowDown size={11} aria-hidden /> : <ArrowUp size={11} aria-hidden />)}
                  </button>
                ) : (
                  c.name
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.rows.map((row, r) => (
          <tr key={r} data-picked={picked.has(r) || undefined}>
            <td className="chat-data-cb">
              <input type="checkbox" checked={picked.has(r)} aria-label={`Pick row ${r + 1}`} onChange={(e) => onPick(r, e.target.checked)} />
            </td>
            {row.map((cell, c) => (
              <CellView
                key={c}
                cell={cell}
                masked={secret[c] && cell.t !== "null" && !revealed.has(`${r}:${c}`)}
                onReveal={() => onReveal(`${r}:${c}`)}
                onOpen={() => onOpenCell(rows.columns[c].name, r, cell.t === "text" ? cell.v : cellText(cell))}
              />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CellView({ cell, masked, onReveal, onOpen }: { cell: DataCell; masked: boolean; onReveal: () => void; onOpen: () => void }) {
  if (masked) {
    return (
      <td className="chat-data-mask">
        <button type="button" onClick={onReveal} title="Hidden because the column looks secret. Click to show.">
          {MASK}
        </button>
      </td>
    );
  }
  const text = cellText(cell);
  if (isLongCell(cell)) {
    return (
      <td>
        <button type="button" className="chat-data-long" onClick={onOpen} title="Open the whole value">
          {text.length > 60 ? `${text.slice(0, 60)}…` : text}
        </button>
      </td>
    );
  }
  return <td data-t={cell.t}>{text}</td>;
}

function CellPanel({ cell, onClose }: { cell: { column: string; row: number; text: string }; onClose: () => void }) {
  const pretty = prettyText(cell.text);
  const [copied, setCopied] = useState(false);
  return (
    <div className="chat-data-cell" role="dialog" aria-label={`${cell.column}, row ${cell.row + 1}`} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="chat-data-cell-head">
        <span>
          {cell.column} · row {cell.row + 1}
          {pretty.json ? " · JSON" : ""}
        </span>
        <span className="chat-data-sp" />
        <button
          type="button"
          className="chat-data-link"
          onClick={() => {
            void navigator.clipboard.writeText(pretty.text).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="chat-data-icon" aria-label="Close" onClick={onClose}>
          <X size={13} />
        </button>
      </div>
      <pre>{pretty.text}</pre>
    </div>
  );
}

function QueryBox({ onRun }: { onRun: (sql: string) => Promise<string | null> }) {
  const shortcut = useFormatShortcut();
  const [open, setOpen] = useState(false);
  const [sql, setSql] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const run = async () => {
    if (!sql.trim() || running) return;
    setRunning(true);
    setError(await onRun(sql));
    setRunning(false);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void run();
    }
  };
  return (
    <div className="chat-data-query" data-open={open || undefined}>
      <div className="chat-data-query-cap">
        <button type="button" className="chat-data-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />} SELECT
        </button>
        {open && (
          <>
            <span className="chat-data-sp" />
            <kbd>{shortcut("⌘↩")}</kbd>
            <button type="button" className="chat-data-ask" onClick={run} disabled={running || !sql.trim()}>
              {running ? "Running…" : "Run"}
            </button>
          </>
        )}
      </div>
      {open && (
        <>
          <textarea
            className="chat-data-sql"
            spellCheck={false}
            rows={3}
            placeholder="SELECT * FROM orders WHERE status = 'pending'"
            aria-label="SQL query"
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={onKey}
          />
          {error && (
            <p className="chat-data-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
