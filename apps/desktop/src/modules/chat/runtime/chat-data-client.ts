/**
 * The Data tab's calls into Rust (`src-tauri/src/chat_data.rs`). Every call names the thread, not
 * a folder: Rust looks the folder up itself, so the webview can never point it at another file.
 */
import { loadTauriCore } from "@/lib/tauri/runtime";

export interface DbFile {
  /** Relative to the chat's folder, or absolute for a file picked in the dialog. */
  path: string;
  size: number;
  picked: boolean;
}

export interface TableInfo {
  name: string;
  kind: "table" | "view";
  count: number | null;
  approx: boolean;
}

export interface DataColumn {
  name: string;
  declType: string;
}

export type DataCell =
  | { t: "null" }
  | { t: "int"; v: number }
  | { t: "real"; v: number }
  | { t: "text"; v: string; cut: boolean }
  | { t: "blob"; size: number };

export interface DataRows {
  columns: DataColumn[];
  rows: DataCell[][];
  more: boolean;
  ms: number;
}

export interface PageRequest {
  table: string;
  sort?: string | null;
  desc?: boolean;
  filter?: string | null;
  offset?: number;
}

export interface DataProbe {
  version: number;
  replaced: boolean;
  size: number;
}

/** Errors Rust sends as a code, not a sentence. */
export const DATA_BUSY = "busy";
export const DATA_REMOTE = "remote";

async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await loadTauriCore();
  return invoke<T>(command, args);
}

export const listChatDatabases = (threadId: string) => call<DbFile[]>("chat_data_list", { threadId });
export const pickChatDatabase = (threadId: string) => call<DbFile | null>("chat_data_pick", { threadId });
export const readChatDataTables = (threadId: string, path: string) => call<TableInfo[]>("chat_data_tables", { threadId, path });
export const readChatDataPage = (threadId: string, path: string, request: PageRequest) =>
  call<DataRows>("chat_data_page", { threadId, path, request });
export const runChatDataQuery = (threadId: string, path: string, sql: string) => call<DataRows>("chat_data_query", { threadId, path, sql });
export const probeChatDatabase = (threadId: string, path: string) => call<DataProbe>("chat_data_probe", { threadId, path });
export const closeChatDatabase = (threadId: string, path: string) => call<void>("chat_data_close", { threadId, path });
