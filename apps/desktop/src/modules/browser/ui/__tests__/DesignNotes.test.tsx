import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({
  commands: [] as [string, Record<string, unknown>][],
  design: [] as ((m: { label: string; local: boolean; payload: unknown }) => void)[],
  load: [] as ((m: { label: string; phase: string }) => void)[],
}));
vi.mock("@/lib/tauri/browser-preview", () => ({
  browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
  designCommand: vi.fn(async (slot: string, command: Record<string, unknown>) => void page.commands.push([slot, command])),
  captureEmbeddedBrowserPreview: vi.fn(async () => "data:image/png;base64,AA=="),
  listenBrowserDesign: vi.fn(async (fn) => (page.design.push(fn), () => page.design.splice(page.design.indexOf(fn), 1))),
  listenBrowserPreviewLoad: vi.fn(async (fn) => (page.load.push(fn), () => page.load.splice(page.load.indexOf(fn), 1))),
}));
vi.mock("@/modules/chat/runtime/chat-runtime-client", () => ({ savePastedAttachment: vi.fn(async (_: string, file: File) => ({ kind: "image", path: `/t/${file.name}`, name: file.name, mimeType: file.type, sizeBytes: 1 })) }));
vi.mock("../../store/useNoteDictation", () => ({ useNoteDictation: () => vi.fn() }));

import type { DesignReport } from "../../domain/design-notes";
import { adoptNotes, notesSent, notesToSend, onSendNotes, openNote, resetDesignNotesForTest, takeDesign, useNotesFor } from "../../store/design-notes-store";
import { useDesignMode } from "../../store/useDesignMode";
import { resetPageEventsForTest } from "../../native/page-events";
import { NoteList, SentNotes } from "../DesignNotes";

const el = (selector: string) => ({ selector, tag: "h1", name: "Heading", text: "Hi", component: "", styles: {}, html: "", box: null });
const note = (id: string, text = id, changes = {}) => ({ id, url: "http://localhost:3000/", text, changes, words: null, els: [el(`#${id}`)] });
const say = (rev: number, notes: ReturnType<typeof note>[], over: Partial<DesignReport> = {}): DesignReport => ({ rev, picking: true, open: null, notes, shoot: null, send: false, ...over });
const at = { slot: "s", owner: "chat", saveTo: "chat" };
const did = (what: string) => page.commands.filter(([, c]) => c.do === what).map(([, c]) => c);
const List = () => <NoteList notes={useNotesFor("chat")} onOpen={openNote} />;

beforeEach(() => {
  resetPageEventsForTest();
  resetDesignNotesForTest();
  page.commands.length = page.design.length = page.load.length = 0;
});

describe("the notes list", () => {
  it("numbers the notes, tells the page, and removes one or all", () => {
    render(<List />);
    act(() => takeDesign(at, say(1, [note("a"), note("b", "", { paddingX: { from: 1, to: 2 } })], { open: "b" })));
    expect(screen.getByText("2 notes")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((li) => li.hasAttribute("data-on"))).toEqual([false, true]);
    expect(did("keep").at(-1)).toMatchObject({ numbers: { a: 1, b: 2 } });

    fireEvent.click(screen.getByRole("button", { name: "Remove note 1" }));
    expect(did("remove")).toEqual([{ do: "remove", ids: ["a"] }]);
    expect(did("keep").at(-1)).toMatchObject({ numbers: { b: 1 } });
    // A late message about the removed note does not bring it back.
    act(() => takeDesign(at, say(2, [note("a"), note("b")])));
    expect(screen.getByText("1 note")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the original only while held, and only with a change to hide", () => {
    render(<List />);
    act(() => takeDesign(at, say(1, [note("a")])));
    expect(screen.queryByText("Hold for original")).toBeNull();
    act(() => takeDesign(at, say(2, [note("a", "a", { gap: { from: 1, to: 2 } })])));
    const hold = screen.getByText("Hold for original");
    fireEvent.pointerDown(hold);
    fireEvent.keyDown(hold, { key: " " });
    expect(did("original").map((c) => c.on)).toEqual([true]);
    // Sent while held: the button goes, the page gets its changes back.
    act(() => takeDesign(at, say(3, [note("a")])));
    expect(did("original").map((c) => c.on)).toEqual([true, false]);
  });

  it("sends a note with its picture, and follows its browser to another agent", async () => {
    takeDesign(at, say(1, [note("a")], { shoot: { id: "a", x: 0, y: 0, width: 50, height: 50, viewportWidth: 100, viewportHeight: 100 } }));
    const [sent] = await notesToSend("chat");
    expect(sent.attachments).toHaveLength(1);
    expect(did("shot")).toEqual([{ do: "shot", id: "a" }]);
    adoptNotes("s", "other");
    expect(await notesToSend("chat")).toEqual([]);
    expect(await notesToSend("other")).toHaveLength(1);
  });

  it("keeps a sent message's notes as a numbered list", () => {
    render(<SentNotes notes={[{ n: "1", says: "Bigger" }]} />);
    expect(screen.getByRole("listitem").textContent).toBe("1Bigger");
  });
});

describe("useDesignMode", () => {
  const setup = async (over: { here?: string; working?: boolean } = {}) => {
    const onNavigate = vi.fn();
    const hook = renderHook(
      (props: { here: string; working: boolean }) =>
        useDesignMode({ slot: "s", ...props, onReport: (report) => takeDesign(at, report), onNavigate, onFailed: vi.fn() }),
      { initialProps: { here: "http://localhost:3000/", working: false, ...over } },
    );
    await waitFor(() => expect(page.load).toHaveLength(1));
    page.commands.length = 0;
    return { ...hook, onNavigate };
  };
  const hears = (payload: object, local = true) => act(async () => page.design.forEach((fn) => fn({ label: "x--s", local, payload: { action: "design", ...payload } })));

  it("starts and stops picking, and puts the notes back on a new document", async () => {
    const { result } = await setup();
    act(() => result.current.setPicking(true));
    expect(did("start")).toMatchObject([{ picking: true, notes: [] }]);
    await hears(say(1, [note("a"), note("bare", "")]));
    await act(async () => page.load.forEach((fn) => fn({ label: "x--s", phase: "finished" })));
    expect(did("start").at(-1)).toMatchObject({ picking: true, notes: [{ id: "a" }, { id: "bare" }], numbers: { a: 1, bare: 2 } });
    await hears(say(2, [note("a"), note("bare", "")], { picking: false }));
    expect(result.current.picking).toBe(false);
    expect(did("remove")).toEqual([{ do: "remove", ids: ["bare"] }]);
    expect(did("start").at(-1)).toMatchObject({ picking: false, notes: [{ id: "a" }] });
  });

  it("clears the try-outs once the agent is done, not before", async () => {
    const { result, rerender } = await setup();
    act(() => result.current.setPicking(true));
    await hears(say(1, [note("a")]));
    await act(async () => notesSent(await notesToSend("chat")));
    expect(did("keep").at(-1)).toEqual({ do: "keep", numbers: {}, seen: 1 });
    rerender({ here: "http://localhost:3000/", working: true });
    expect(did("settle")).toEqual([]);
    rerender({ here: "http://localhost:3000/", working: false });
    expect(did("settle")).toHaveLength(1);
  });

  it("opens a note on its page, going there first when the browser is elsewhere", async () => {
    const { onNavigate, rerender } = await setup({ here: "http://localhost:3000/other" });
    act(() => takeDesign(at, say(1, [note("a")])));
    const [a] = await notesToSend("chat");
    await act(async () => openNote(a));
    expect(onNavigate).toHaveBeenCalledWith("http://localhost:3000/");
    expect(did("open")).toEqual([]);
    await act(async () => page.load.forEach((fn) => fn({ label: "x--s", phase: "finished" })));
    expect(did("open")).toHaveLength(1);
    rerender({ here: "http://localhost:3000/#top", working: false });
    await act(async () => openNote(a));
    expect(did("open")).toHaveLength(2);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("tells the composer whether the ⌘Enter came from a page on this machine", async () => {
    const { result } = await setup();
    const composer = vi.fn();
    onSendNotes("chat", composer);
    act(() => result.current.setPicking(true));
    await hears(say(1, [note("a")], { send: true }), false);
    await hears(say(2, [note("a")], { send: true }), true);
    expect(composer.mock.calls).toEqual([[false], [true]]);
  });
});
