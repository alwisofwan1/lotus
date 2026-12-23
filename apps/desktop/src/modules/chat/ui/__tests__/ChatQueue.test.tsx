import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { QueuedMessage } from "../../domain/queue";
import { ChatQueue, type QueueView } from "../ChatQueue";

const a: QueuedMessage = { id: "q-a", text: "also check CI", attachments: [] };
const b: QueuedMessage = { id: "q-b", text: "then write the plan", attachments: [] };

const view = (over: Partial<QueueView> = {}): QueueView => ({
  items: [a, b],
  phase: "waiting",
  onSteer: vi.fn(),
  onEdit: vi.fn(),
  onRemove: vi.fn(),
  onClear: vi.fn(),
  onSendNext: vi.fn(),
  onEditing: vi.fn(),
  ...over,
});

const row = (text: string) => screen.getByText(text).closest("li") as HTMLElement;

describe("ChatQueue", () => {
  it("draws nothing with nothing waiting", () => {
    const { container } = render(<ChatQueue steered={[]} queue={view({ items: [] })} running />);
    expect(container.firstChild).toBeNull();
  });

  it("lists what waits in order, under Up next, with three verbs while the turn runs", () => {
    const queue = view();
    render(<ChatQueue steered={[]} queue={queue} running />);
    expect(screen.getByText("Up next")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("also check CI"),
      expect.stringContaining("then write the plan"),
    ]);
    fireEvent.click(within(row("also check CI")).getByRole("button", { name: "Steer now" }));
    expect(queue.onSteer).toHaveBeenCalledWith("q-a");
    fireEvent.click(within(row("then write the plan")).getByRole("button", { name: "Remove" }));
    expect(queue.onRemove).toHaveBeenCalledWith("q-b");
  });

  it("reads and edits only the typed words of a message with notes", () => {
    const text = `<picked-elements>\n<pick page="http://localhost:3000/" selector="h1" element="h1" n="1" note="Bigger" />\n</picked-elements>\n\nPlease`;
    const queue = view({ items: [{ id: "q-n", text, attachments: [] }] });
    render(<ChatQueue steered={[]} queue={queue} running />);
    fireEvent.click(within(row("Please · 1 note")).getByRole("button", { name: "Edit" }));
    const editor = screen.getByRole("textbox", { name: "Edit queued message" });
    expect(editor).toHaveProperty("value", "Please");
    fireEvent.change(editor, { target: { value: "Thanks" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(queue.onEdit).toHaveBeenCalledWith("q-n", text.replace("Please", "Thanks"));
  });

  it("shows a steered message with what it waits for, and no verbs: it has left", () => {
    render(<ChatQueue steered={[{ clientRequestId: "r", text: "stop after this", mode: "steer" }]} queue={view({ items: [] })} running />);
    const steered = row("stop after this");
    expect(steered.hasAttribute("data-steered")).toBe(true);
    expect(within(steered).getByText("after this step")).toBeTruthy();
    expect(within(steered).queryByRole("button")).toBeNull();
  });

  it("when paused: no Steer now, and Send next and Clear in the caption", () => {
    const queue = view({ phase: "paused" });
    render(<ChatQueue steered={[]} queue={queue} running={false} />);
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Steer now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Send next/ }));
    expect(queue.onSendNext).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(queue.onClear).toHaveBeenCalledOnce();
  });

  it("edits in place: Enter saves, and the editor is reported open meanwhile", () => {
    const queue = view();
    render(<ChatQueue steered={[]} queue={queue} running />);
    fireEvent.click(within(row("then write the plan")).getByRole("button", { name: "Edit" }));
    const editor = screen.getByRole("textbox", { name: "Edit queued message" }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(editor);
    expect(queue.onEditing).toHaveBeenLastCalledWith("q-b");
    fireEvent.change(editor, { target: { value: "then write it to plans/" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(queue.onEdit).toHaveBeenCalledWith("q-b", "then write it to plans/");
    expect(queue.onEditing).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("Escape keeps the old words, and Shift+Enter does not save", () => {
    const queue = view();
    render(<ChatQueue steered={[]} queue={queue} running />);
    fireEvent.click(within(row("also check CI")).getByRole("button", { name: "Edit" }));
    const editor = screen.getByRole("textbox", { name: "Edit queued message" });
    fireEvent.change(editor, { target: { value: "something else" } });
    fireEvent.keyDown(editor, { key: "Enter", shiftKey: true });
    expect(queue.onEdit).not.toHaveBeenCalled();
    fireEvent.keyDown(editor, { key: "Escape" });
    expect(queue.onEdit).not.toHaveBeenCalled();
    expect(screen.getByText("also check CI")).toBeTruthy();
  });
});
