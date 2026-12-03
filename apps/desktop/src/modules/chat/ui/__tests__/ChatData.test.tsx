import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DataRows, DbFile, TableInfo } from "../../runtime/chat-data-client";

const client = vi.hoisted(() => ({
  pickChatDatabase: vi.fn(),
  readChatDataTables: vi.fn(),
  readChatDataPage: vi.fn(),
  runChatDataQuery: vi.fn(),
  probeChatDatabase: vi.fn(),
  closeChatDatabase: vi.fn(),
  listChatDatabases: vi.fn(),
}));
vi.mock("../../runtime/chat-data-client", async (actual) => ({ ...(await actual<object>()), ...client }));

import { ChatData } from "../ChatData";

const files: DbFile[] = [{ path: "prisma/dev.db", size: 2048, picked: false }];
const tables: TableInfo[] = [{ name: "users", kind: "table", count: 2, approx: false }];
const users: DataRows = {
  columns: [
    { name: "id", declType: "INTEGER" },
    { name: "email", declType: "TEXT" },
    { name: "api_key", declType: "TEXT" },
  ],
  rows: [
    [{ t: "int", v: 1 }, { t: "text", v: "dev@example.com", cut: false }, { t: "text", v: "sk_live_secret", cut: false }],
    [{ t: "int", v: 2 }, { t: "text", v: "qa@example.com", cut: false }, { t: "null" }],
  ],
  more: false,
  ms: 1,
};

function view(props: Partial<Parameters<typeof ChatData>[0]> = {}) {
  const onAsk = vi.fn();
  const onPlace = vi.fn();
  render(<ChatData threadId="t1" shown={false} files={files} place={null} onPlace={onPlace} onPicked={vi.fn()} onAsk={onAsk} {...props} />);
  return { onAsk, onPlace };
}

describe("ChatData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.readChatDataTables.mockResolvedValue(tables);
    client.readChatDataPage.mockResolvedValue(users);
    client.closeChatDatabase.mockResolvedValue(undefined);
  });

  it("hides a secret column until the cell is clicked", async () => {
    view();
    await screen.findByText("dev@example.com");
    expect(screen.queryByText("sk_live_secret")).toBeNull();
    fireEvent.click(screen.getAllByTitle(/looks secret/)[0]);
    expect(screen.getByText("sk_live_secret")).toBeTruthy();
  });

  it("asks the agent about picked rows with the secret still masked", async () => {
    const { onAsk } = view();
    await screen.findByText("dev@example.com");
    fireEvent.click(screen.getByLabelText("Pick row 1"));
    fireEvent.click(screen.getByRole("button", { name: "Ask agent" }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    const text = onAsk.mock.calls[0][0] as string;
    expect(text).toContain("1 row from `users` in `prisma/dev.db`");
    expect(text).toContain("dev@example.com");
    expect(text).not.toContain("sk_live_secret");
  });

  it("shows the refusal for a query that writes", async () => {
    client.runChatDataQuery.mockRejectedValue(new Error("The Data tab only reads. This statement is not allowed."));
    view();
    await screen.findByText("dev@example.com");
    fireEvent.click(screen.getByRole("button", { name: /SELECT/ }));
    fireEvent.change(screen.getByLabelText("SQL query"), { target: { value: "DELETE FROM users" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The Data tab only reads. This statement is not allowed.");
  });

  it("sorts by a column through Rust, not in the page", async () => {
    view();
    await screen.findByText("dev@example.com");
    fireEvent.click(screen.getByRole("button", { name: /^email/ }));
    await waitFor(() =>
      expect(client.readChatDataPage).toHaveBeenLastCalledWith("t1", "prisma/dev.db", expect.objectContaining({ table: "users", sort: "email", desc: false })),
    );
  });

  it("offers Open file… when the folder has no database", () => {
    view({ files: [] });
    expect(screen.getByText("No SQLite database in this folder")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open file…" })).toBeTruthy();
  });
});
