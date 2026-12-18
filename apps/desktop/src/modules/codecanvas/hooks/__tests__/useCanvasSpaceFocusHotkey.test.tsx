import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { useCanvasSpaceFocus } from "../useCanvasSpaceFocus";
import { spaceFocusButtonTitle } from "../useCanvasSpaceFocusHotkey";
import { UNBOUND_CHORD } from "../../services/canvas-hotkeys";
import { canvasActiveFrameStore } from "../../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";
import { canvasSpaceFocusStore } from "../../services/canvas-space-focus-store";

const frame = (id: string): Node => ({ id, type: "frame", position: { x: 0, y: 0 }, width: 800, height: 600, data: { title: id } });

let platform = "MacIntel";

function setup() {
  const board = { x: 10, y: 20, zoom: 0.3 };
  let viewport = board;
  const flow = {
    getViewport: vi.fn(() => viewport),
    setViewport: vi.fn(async (v: typeof viewport) => {
      viewport = v;
      return true;
    }),
  };
  const focusFrame = vi.fn((id: string) => {
    viewport = { x: -100, y: -100, zoom: 1 };
    canvasActiveFrameStore.set("c1", id);
  });
  renderHook(() =>
    useCanvasSpaceFocus({
      flowInstance: flow as never,
      canvasKey: "c1",
      nodesRef: { current: [frame("a"), frame("b")] },
      focusedNodeIdRef: { current: null },
      boardReady: false,
      focusFrame,
    }),
  );
  return { flow, focusFrame, board };
}

/** ⌘↵ on macOS, Ctrl+Enter elsewhere — the platform's own primary modifier. */
function pressModEnter(target: EventTarget = window) {
  const mac = platform === "MacIntel";
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: mac, ctrlKey: !mac, bubbles: true }));
  });
}

function focusIn(html: string, selector: string): HTMLElement {
  document.body.innerHTML = html;
  const el = document.querySelector<HTMLElement>(selector)!;
  el.focus();
  return el;
}

beforeEach(() => {
  canvasSpaceFocusStore.reset();
  window.localStorage.clear(); // the canvas remembers the Space it was left in Focus
  canvasActiveFrameStore.reset();
  canvasFrameOverviewStore.close();
  vi.spyOn(navigator, "platform", "get").mockImplementation(() => platform);
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe.each(["MacIntel", "Win32"])("⌘↵ / Ctrl+Enter toggles Space Focus (%s)", (p) => {
  beforeEach(() => {
    platform = p;
  });

  it("enters Focus on the active Space, then leaves it with the glide back", () => {
    const t = setup();
    canvasActiveFrameStore.set("c1", "b");
    pressModEnter();
    expect(t.focusFrame).toHaveBeenCalledWith("b");
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");

    pressModEnter();
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
    expect(t.flow.setViewport).toHaveBeenLastCalledWith(t.board, expect.objectContaining({ interpolate: "smooth" }));
  });

  it("with no stored active Space, the first Space is the active one", () => {
    const t = setup();
    pressModEnter();
    expect(t.focusFrame).toHaveBeenCalledWith("a");
  });

  it("a focused text field keeps the chord (it is a confirm key there)", () => {
    const t = setup();
    const input = focusIn("<textarea></textarea>", "textarea");
    pressModEnter(input);
    expect(t.focusFrame).not.toHaveBeenCalled();
  });

  it("an open dialog keeps the chord", () => {
    const t = setup();
    const btn = focusIn('<div role="dialog"><button>OK</button></div>', "button");
    pressModEnter(btn);
    expect(t.focusFrame).not.toHaveBeenCalled();
  });
});

describe("a focused terminal", () => {
  const term = () => focusIn('<div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div>', "textarea");

  it("on macOS gives ⌘↵ to the canvas (⌘ never reaches the PTY)", () => {
    platform = "MacIntel";
    const t = setup();
    pressModEnter(term());
    expect(t.focusFrame).toHaveBeenCalledWith("a");
  });

  it("off macOS keeps Ctrl+Enter", () => {
    platform = "Win32";
    const t = setup();
    pressModEnter(term());
    expect(t.focusFrame).not.toHaveBeenCalled();
  });
});

describe("spaceFocusButtonTitle", () => {
  it("names the chord in each platform's spelling", () => {
    expect(spaceFocusButtonTitle("mod+enter", "MacIntel")).toBe("Focus this Space (⌘↵): it fills the window (Esc returns to the board)");
    expect(spaceFocusButtonTitle("mod+enter", "Win32")).toBe("Focus this Space (Ctrl+Enter): it fills the window (Esc returns to the board)");
  });

  it("leaves the chord out when it is unbound", () => {
    expect(spaceFocusButtonTitle(UNBOUND_CHORD, "MacIntel")).toBe("Focus this Space: it fills the window (Esc returns to the board)");
  });
});

describe("two levels: a Space goes up to the Overview in one step", () => {
  beforeEach(() => {
    platform = "MacIntel";
  });

  function withOverview() {
    const toggle = vi.fn();
    const off = canvasFrameOverviewStore.onToggleRequest(toggle);
    return { toggle, off };
  }

  it("⌘↵ in a Space asks for the Overview, not the board", () => {
    const t = setup();
    const o = withOverview();
    canvasActiveFrameStore.set("c1", "b");
    pressModEnter();
    expect(canvasSpaceFocusStore.get().frameId).toBe("b");
    pressModEnter();
    o.off();
    expect(o.toggle).toHaveBeenCalledTimes(1);
    expect(t.flow.setViewport).not.toHaveBeenCalledWith(t.board, expect.anything());
  });

  it("Esc in a Space asks for the Overview", () => {
    setup();
    const o = withOverview();
    act(() => {
      canvasSpaceFocusStore.request("a");
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    o.off();
    expect(o.toggle).toHaveBeenCalledTimes(1);
  });

  it("⌃0 toggles the Overview from anywhere on the canvas", () => {
    setup();
    const o = withOverview();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "0", code: "Digit0", ctrlKey: true, bubbles: true }));
    });
    o.off();
    expect(o.toggle).toHaveBeenCalledTimes(1);
  });
});
