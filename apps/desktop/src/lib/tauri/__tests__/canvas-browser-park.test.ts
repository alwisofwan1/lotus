import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_cmd: string, _args: unknown) => undefined);
vi.mock("@/lib/tauri/runtime", () => ({
  isTauri: () => false,
  tauriInvoke: (cmd: string, args: unknown) => invoke(cmd, args),
}));

import { syncCanvasBrowserBounds } from "@/lib/tauri/canvas-browser";
import { setUiZoom } from "@/lib/ui-zoom";
import { CANVAS_BROWSER_PARKED_BOUNDS } from "@/modules/codecanvas/services/viewport/canvas-viewport-policy";

afterEach(async () => {
  invoke.mockClear();
  await setUiZoom(1);
});

const sent = () => (invoke.mock.calls.at(-1)?.[1] as { bounds: Record<string, unknown> }).bounds;

// Seen 2026-12-14: at UI zoom 125% the 1×1 park signal went out as 1.25 px, so Rust shrank the
// node instead of hiding it. A park is now a flag the zoom cannot touch.
describe("parking a Canvas browser", () => {
  it("says so with a flag, at any UI zoom", async () => {
    await setUiZoom(1.25);
    await syncCanvasBrowserBounds("node-1", { ...CANVAS_BROWSER_PARKED_BOUNDS, zoomFactor: 0.8 });
    expect(sent()).toMatchObject({ parked: true });
  });

  it("scales live bounds by the UI zoom and does not park them", async () => {
    await setUiZoom(1.25);
    await syncCanvasBrowserBounds("node-1", { x: 10, y: 20, width: 100, height: 50 });
    expect(sent()).toEqual({ x: 12.5, y: 25, width: 125, height: 62.5, parked: false });
  });
});
