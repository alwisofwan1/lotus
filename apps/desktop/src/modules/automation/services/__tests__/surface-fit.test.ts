import { describe, expect, it } from "vitest";

import { PANE_OVERLAY_BELOW, surfaceFit } from "../surface-fit";

describe("surfaceFit", () => {
  it("keeps list and pane side by side before the surface is measured", () => {
    expect(surfaceFit(0)).toEqual({ pane: "inline" });
    expect(surfaceFit(Number.NaN)).toEqual({ pane: "inline" });
  });

  it("lays the pane over the list only when both no longer fit", () => {
    expect(surfaceFit(PANE_OVERLAY_BELOW)).toEqual({ pane: "inline" });
    expect(surfaceFit(PANE_OVERLAY_BELOW - 1)).toEqual({ pane: "overlay" });
  });
});
