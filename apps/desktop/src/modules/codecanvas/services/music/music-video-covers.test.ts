import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { VIDEO_COVER_SELECTORS, measureVideoCovers, mergeVideoCovers, videoCutoutClipPath } from "./music-video-covers";
import { ensureVideoHost, flushVideoHostLayoutForTests, registerVideoSlot, resetVideoHostForTests, setVideoHostActive } from "./music-video-host";

function boxed(className: string, left: number, top: number, right: number, bottom: number): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.getBoundingClientRect = () => new DOMRect(left, top, right - left, bottom - top);
  document.body.appendChild(element);
  return element;
}

afterEach(() => {
  resetVideoHostForTests();
  document.body.innerHTML = "";
});

const video = { left: 100, top: 100, right: 500, bottom: 300 };

describe("video covers", () => {
  it("cuts the open Dock out of the video, and heals the cut when it closes", () => {
    window.innerWidth = 1440;
    window.innerHeight = 900;
    const player = ensureVideoHost();
    setVideoHostActive(true);
    const slot = boxed("slot", 100, 100, 500, 300);
    registerVideoSlot(slot, { kind: "node" });
    flushVideoHostLayoutForTests();
    expect(player.style.clipPath).not.toContain("path(");
    expect(slot.hasAttribute("data-video-live")).toBe(true);

    const dock = boxed("canvas-dock", 400, 50, 900, 800);
    expect(flushVideoHostLayoutForTests()).toBe(true);
    expect(measureVideoCovers(video)).toHaveLength(1);

    dock.remove();
    expect(flushVideoHostLayoutForTests()).toBe(true);
    expect(measureVideoCovers(video)).toHaveLength(0);

    setVideoHostActive(false);
    expect(slot.hasAttribute("data-video-live")).toBe(false);
  });

  it("ignores chrome that is hidden or somewhere else", () => {
    boxed("canvas-nl-bar", 200, 200, 400, 260).style.opacity = "0";
    boxed("canvas-tool-rail", 0, 100, 60, 300);
    expect(measureVideoCovers(video)).toEqual([]);
  });

  it("writes the hole in the video's own coordinates", () => {
    expect(videoCutoutClipPath(video, [])).toBe("none");
    expect(videoCutoutClipPath(video, [{ left: 400, top: 50, right: 900, bottom: 800, radius: 0 }])).toContain("M300 -50H800V700H300Z");
  });

  it("merges overlapping covers, so evenodd never paints their overlap again", () => {
    const dock = { left: 400, top: 50, right: 900, bottom: 800, radius: 14 };
    const inside = { left: 500, top: 60, right: 700, bottom: 100, radius: 8 };
    const across = { left: 300, top: 700, right: 500, bottom: 850, radius: 8 };
    expect(mergeVideoCovers([inside, dock])).toEqual([dock]);
    expect(mergeVideoCovers([dock, across])).toEqual([{ left: 300, top: 50, right: 900, bottom: 850, radius: 0 }]);
  });

  it("names classes the canvas still uses", () => {
    const root = join(process.cwd(), "src/modules/codecanvas");
    const source = ["components", "containers"]
      .flatMap((dir) => readdirSync(join(root, dir)).filter((f) => f.endsWith(".tsx")).map((f) => readFileSync(join(root, dir, f), "utf8")))
      .join("\n");
    for (const selector of VIDEO_COVER_SELECTORS) expect(source, selector).toMatch(new RegExp(`className=\\{?["\`]${selector.slice(1)}[ "\`]`));
  });
});
