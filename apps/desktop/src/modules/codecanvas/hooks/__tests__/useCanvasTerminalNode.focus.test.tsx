// The keyboard stays in a Canvas Terminal. Runs the real runtime hook and the real xterm; only the
// PTY registry and the addons are faked.
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Output = (data: string) => void;
const pty = vi.hoisted(() => ({
  output: null as Output | null,
  live: new Set<string>(),
  spawnCwds: [] as string[],
  linkOptions: [] as { cwd?: string }[],
}));

vi.mock("@/modules/codespace/services/terminal-addons", () => ({
  loadTerminalAddons: async (_term: unknown, _disposed: unknown, options: { cwd?: string }) => {
    pty.linkOptions.push(options);
    return {
      fitAddon: { fit() {} },
      webglAddon: null,
      searchAddon: { findNext: () => true, findPrevious: () => true, clearDecorations() {} },
      dispose() {},
    };
  },
  activateWebglRenderer: async () => null,
}));
vi.mock("@/modules/codespace/services/terminal-session-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createTerminalSession: (request: { paneId: string; cwd: string; onOutput: Output }) => {
    pty.live.add(request.paneId);
    pty.spawnCwds.push(request.cwd);
    pty.output = request.onOutput;
    return { connectPromise: Promise.resolve() };
  },
  attachTerminalSession: (paneId: string, onOutput: Output) => {
    if (!pty.live.has(paneId)) return false;
    pty.output = onOutput;
    return true;
  },
  detachTerminalSession: () => {},
  resizeTerminalSession: () => {},
  writeTerminalSession: () => {},
}));

import {
  clearTerminalKeyboardRequest,
  requestTerminalKeyboard,
} from "@/modules/codecanvas/services/terminal/terminal-keyboard-request";
import { useCanvasTerminalNode, type UseCanvasTerminalNodeResult } from "../useCanvasTerminalNode";

let node: UseCanvasTerminalNodeResult;

/** The node persists each reported folder and gets it back as `cwd`, as the canvas does. */
function Harness({ paneId = "pane-1" }: { paneId?: string }) {
  const [cwd, setCwd] = useState("/w/a/b");
  // eslint-disable-next-line react-hooks/globals -- the test reads the latest result
  node = useCanvasTerminalNode({ id: "n1", runtimePaneId: paneId, cwd, onCwdChange: setCwd });
  return <div ref={node.containerRef} />;
}

const settle = (ms = 300) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const terminalInput = () => document.querySelector<HTMLElement>("textarea.xterm-helper-textarea");
const cd = (path: string) => act(() => pty.output?.(`\x1b]777;lotus-cwd=${path}\x07$ `));

describe("Canvas Terminal keyboard", () => {
  beforeEach(() => {
    Object.assign(pty, { output: null, live: new Set(), spawnCwds: [], linkOptions: [] });
    clearTerminalKeyboardRequest("n1");
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 480));
  });
  afterEach(() => {
    document.querySelectorAll("[data-test-extra]").forEach((el) => el.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the same xterm and the keyboard through a cd", async () => {
    render(<Harness />);
    await settle();
    const input = terminalInput();
    act(() => input?.focus());

    cd("/w/a");
    await settle();

    expect(node.currentCwd).toBe("/w/a");
    expect(terminalInput()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(pty.linkOptions).toHaveLength(1);
  });

  it("still resolves file links in the folder the shell moved to", async () => {
    render(<Harness />);
    await settle();
    cd("/w/a");
    expect(pty.linkOptions[0].cwd).toBe("/w/a");
  });

  it("restarts in the last folder", async () => {
    const view = render(<Harness />);
    await settle();
    cd("/w/a");
    view.rerender(<Harness paneId="pane-1:recover" />);
    await settle();
    expect(pty.spawnCwds).toEqual(["/w/a/b", "/w/a"]);
  });

  it("takes the keyboard when the user opened it, and not when a board is restored", async () => {
    const restored = render(<Harness />);
    await settle();
    expect(document.activeElement).toBe(document.body);
    restored.unmount();

    requestTerminalKeyboard("n1");
    render(<Harness paneId="pane-2" />);
    await settle();
    expect(document.activeElement).toBe(terminalInput());
  });

  it("does not take the keyboard from a field the user writes in", async () => {
    const field = document.body.appendChild(document.createElement("input"));
    field.dataset.testExtra = "";
    field.focus();
    requestTerminalKeyboard("n1");
    render(<Harness />);
    await settle();
    expect(document.activeElement).toBe(field);
  });

  it("returns the keyboard when search closes", async () => {
    render(<Harness />);
    await settle();
    act(() => node.openSearch());
    expect(node.searchVisible).toBe(true);
    act(() => node.closeSearch());
    expect(document.activeElement).toBe(terminalInput());
  });
});
