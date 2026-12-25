import { describe, expect, it } from "vitest";
import { nameSessionFromAsk, refineSessionTitle, renameSession, titleFromAsk } from "../session-activity";
import { createInMemoryCanvasSessionStore } from "../session-store";
import type { CanvasSessionRecord } from "../session-record";

function session(overrides: Partial<CanvasSessionRecord> = {}): CanvasSessionRecord {
  return {
    id: "s1",
    projectId: "cp_1",
    nodeId: "n1",
    runner: "claude",
    cwd: "/tmp/demo",
    title: "Bima · sesi baru",
    titleSource: "auto",
    status: "live",
    origin: "manual",
    turnCount: 0,
    lastActivityAt: 1_000,
    createdAt: 1_000,
    ...overrides,
  };
}

describe("titleFromAsk", () => {
  it("truncates at a word boundary", () => {
    const title = titleFromAsk(
      "tolong periksa kenapa panel sesi tidak pernah memperbarui judulnya setelah percakapan berjalan",
    );
    expect(title.length).toBeLessThanOrEqual(65);
    expect(title.endsWith("…")).toBe(true);
    expect(title).not.toMatch(/\s…$/);
  });

  it("keeps a slash command exactly as typed", () => {
    expect(titleFromAsk("/review --fix")).toBe("/review --fix");
  });
});

/** The row after `ask`, as it is stored, and how many times it was written. */
async function named(row: CanvasSessionRecord, ask: string) {
  const store = createInMemoryCanvasSessionStore();
  await store.upsert(row);
  let writes = 0;
  const counting = { ...store, upsert: async (s: CanvasSessionRecord) => { writes += 1; await store.upsert(s); } };
  await nameSessionFromAsk(counting, row, ask);
  return { ...(await store.list("cp_1"))[0], writes };
}

describe("nameSessionFromAsk", () => {
  it("names an untitled conversation after the first thing asked of it", async () => {
    expect(await named(session(), "perbaiki resume\n\n  yang putus")).toMatchObject({ title: "perbaiki resume yang putus", titleSource: "prompt" });
  });

  it.each([
    ["a title that is already real", session({ title: "perbaiki resume", titleSource: "prompt" }), "lanjut"],
    ["a title a person chose", session({ titleSource: "manual" }), "apa kabar"],
    ["an empty ask", session(), "  \n "],
    ["a mouse report that reached the ask buffer", session(), "<0;50;20M<0;50;20m<0;41;21M"],
  ])("writes nothing for %s", async (_name, row, ask) => {
    expect(await named(row, ask)).toMatchObject({ title: row.title, writes: 0 });
  });

  it("heals a title stuck on such a report, also in its shortened form", async () => {
    expect((await named(session({ title: "<0;50;20M<0;50;20m<0;41;21M<0;4…" }), "buatkan pantun")).title).toBe("buatkan pantun");
  });
});

describe("renameSession", () => {
  it("keeps the title a person typed, and ignores an empty one", async () => {
    const store = createInMemoryCanvasSessionStore();
    await store.upsert(session());
    await renameSession(store, session(), "  ");
    expect((await store.list("cp_1"))[0].titleSource).toBe("auto");
    await renameSession(store, session(), " Resume fix ");
    expect((await store.list("cp_1"))[0]).toMatchObject({ title: "Resume fix", titleSource: "manual" });
  });
});

describe("refineSessionTitle", () => {
  it("replaces the first ask with the model's title", async () => {
    const store = createInMemoryCanvasSessionStore();
    const row = session({ title: "buat pantun", titleSource: "prompt" });
    await store.upsert(row);
    const next = await refineSessionTitle(store, row, async () => "  Pantun tentang ngoding ");
    expect(next).toMatchObject({ title: "Pantun tentang ngoding", titleSource: "auto" });
    expect((await store.list("cp_1"))[0].title).toBe("Pantun tentang ngoding");
  });

  it("keeps a rename made while the model was answering", async () => {
    const store = createInMemoryCanvasSessionStore();
    const row = session({ title: "buat pantun", titleSource: "prompt" });
    await store.upsert(row);
    const next = await refineSessionTitle(store, row, async () => {
      await store.upsert({ ...row, title: "Mine", titleSource: "manual" });
      return "Pantun tentang ngoding";
    });
    expect(next).toBeNull();
    expect((await store.list("cp_1"))[0]).toMatchObject({ title: "Mine", titleSource: "manual" });
  });

  it("writes nothing for an empty answer", async () => {
    const store = createInMemoryCanvasSessionStore();
    const row = session({ title: "buat pantun", titleSource: "prompt" });
    await store.upsert(row);
    expect(await refineSessionTitle(store, row, async () => "  ")).toBeNull();
    expect((await store.list("cp_1"))[0].titleSource).toBe("prompt");
  });
});
