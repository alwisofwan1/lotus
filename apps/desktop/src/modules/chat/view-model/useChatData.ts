"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { changedTables, mayRefreshGrid, newRowsLabel } from "../domain/data";
import type { DataPlace } from "../domain/workbench";
import {
  DATA_BUSY,
  closeChatDatabase,
  listChatDatabases,
  probeChatDatabase,
  readChatDataPage,
  readChatDataTables,
  runChatDataQuery,
  type DataRows,
  type DbFile,
  type TableInfo,
} from "../runtime/chat-data-client";

const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

/**
 * The databases in a local chat's folder, scanned again when `refreshKey` moves (a turn ended).
 * A file picked in the dialog joins the list for this session. Remote chats get none.
 */
export function useChatDatabases(threadId: string | null, local: boolean, refreshKey: string) {
  const [found, setFound] = useState<{ threadId: string; files: DbFile[] } | null>(null);
  const [picked, setPicked] = useState<Record<string, DbFile[]>>({});
  useEffect(() => {
    if (!threadId || !local) return;
    let live = true;
    listChatDatabases(threadId).then(
      (files) => live && setFound({ threadId, files }),
      () => live && setFound({ threadId, files: [] }),
    );
    return () => {
      live = false;
    };
  }, [threadId, local, refreshKey]);
  const scanned = threadId && found?.threadId === threadId ? found.files : [];
  const extra = (threadId && picked[threadId]) || [];
  const files = [...scanned, ...extra.filter((p) => !scanned.some((s) => s.path === p.path))];
  const addPicked = useCallback(
    (file: DbFile) => {
      if (!threadId) return;
      setPicked((all) => ({ ...all, [threadId]: [...(all[threadId] ?? []).filter((f) => f.path !== file.path), file] }));
    },
    [threadId],
  );
  return { files, addPicked };
}

export interface GridView {
  scrollTop: number;
  picked: number;
  cellOpen: boolean;
}

export type LiveState = "live" | "busy" | "off";

interface Sort {
  column: string;
  desc: boolean;
}

/**
 * One database open in the Data tab: its tables, the open table's rows, and a probe once a second
 * while the tab is on screen. A change redraws the grid only when `view()` says nobody is reading;
 * otherwise `pending` holds the chip's words until `showPending`.
 */
export function useChatData(input: {
  threadId: string;
  path: string | null;
  table: string | null;
  shown: boolean;
  onPlace: (place: DataPlace) => void;
  view: () => GridView;
}) {
  const { threadId, path, shown, onPlace, view } = input;
  const [tables, setTables] = useState<TableInfo[] | null>(null);
  const [before, setBefore] = useState<TableInfo[] | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<DataRows | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>("off");
  const [sort, setSort] = useState<Sort | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const table = tables ? (tables.some((t) => t.name === input.table) ? input.table : (tables[0]?.name ?? null)) : null;

  // Refs so the probe loop reads the newest values without restarting every second.
  const state = useRef({ table, sort, filter, tables, version: null as number | null });
  state.current = { ...state.current, table, sort, filter, tables };

  const readTables = useCallback(async () => {
    if (!path) return null;
    const prev = state.current.tables;
    const next = await readChatDataTables(threadId, path);
    setBefore(prev);
    setChanged(changedTables(prev, next));
    setTables(next);
    return next;
  }, [threadId, path]);

  const readPage = useCallback(
    async (offset = 0) => {
      const { table: t, sort: s, filter: f } = state.current;
      if (!path || !t) return;
      const page = await readChatDataPage(threadId, path, { table: t, sort: s?.column ?? null, desc: s?.desc ?? false, filter: f || null, offset });
      setRows((prev) => (offset > 0 && prev ? { ...page, rows: [...prev.rows, ...page.rows] } : page));
      setPending(null);
    },
    [threadId, path],
  );

  // A new database: read its tables; close the reader when the tab moves on.
  useEffect(() => {
    if (!path) return;
    let live = true;
    setTables(null);
    setBefore(null);
    setRows(null);
    setError(null);
    setNotice(null);
    state.current.version = null;
    readChatDataTables(threadId, path).then(
      (t) => live && setTables(t),
      (e) => live && setError(message(e)),
    );
    return () => {
      live = false;
      void closeChatDatabase(threadId, path).catch(() => {});
    };
  }, [threadId, path]);

  // A new table, sort or filter: the first page again.
  useEffect(() => {
    if (!table) return;
    let live = true;
    readPage(0).catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [table, sort, filter, readPage]);

  // The probe: once a second while shown. `data_version` says another connection wrote.
  useEffect(() => {
    if (!shown || !path) {
      setLive("off");
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const probe = await probeChatDatabase(threadId, path);
        if (stop) return;
        setLive("live");
        const first = state.current.version === null;
        const moved = !first && probe.version !== state.current.version;
        state.current.version = probe.version;
        if (probe.replaced || moved) {
          const open = state.current.table;
          const old = state.current.tables?.find((t) => t.name === open);
          const next = await readTables();
          if (stop || !next) return;
          if (probe.replaced) {
            const gone = open && !next.some((t) => t.name === open);
            setNotice(gone ? `The database was made again. ${open} is gone, showing ${next[0]?.name ?? "nothing"}.` : "The database was made again.");
            if (gone && next[0]) onPlace({ path, table: next[0].name });
            await readPage(0);
          } else if (mayRefreshGrid(view())) {
            await readPage(0);
          } else {
            const now = next.find((t) => t.name === open);
            if (old?.count !== now?.count) setPending(newRowsLabel(old?.count ?? null, now?.count ?? null));
          }
        }
      } catch (e) {
        if (stop) return;
        const text = message(e);
        if (text === DATA_BUSY) setLive("busy");
        else setError(text);
      }
      if (!stop) timer = setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [shown, threadId, path, readTables, readPage, onPlace, view]);

  const loadMore = useCallback(async () => {
    if (!rows?.more) return;
    setLoadingMore(true);
    try {
      await readPage(rows.rows.length);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoadingMore(false);
    }
  }, [rows, readPage]);

  const showPending = useCallback(() => {
    readPage(0).catch((e) => setError(message(e)));
  }, [readPage]);

  const toggleSort = useCallback((column: string) => {
    setSort((s) => (s?.column !== column ? { column, desc: false } : s.desc ? null : { column, desc: true }));
  }, []);

  const query = useCallback(
    async (sql: string): Promise<{ rows: DataRows } | { error: string }> => {
      if (!path) return { error: "Open a database first." };
      try {
        return { rows: await runChatDataQuery(threadId, path, sql) };
      } catch (e) {
        return { error: message(e) };
      }
    },
    [threadId, path],
  );

  // Table switch resets the reading state that belongs to one table.
  const [seenTable, setSeenTable] = useState(table);
  if (seenTable !== table) {
    setSeenTable(table);
    setSort(null);
    setFilter("");
    setPending(null);
  }

  return {
    tables,
    before,
    changed,
    table,
    rows,
    error,
    notice,
    dismissNotice: () => setNotice(null),
    clearError: () => setError(null),
    live,
    sort,
    toggleSort,
    filter,
    setFilter,
    pending,
    showPending,
    loadMore,
    loadingMore,
    query,
  };
}
