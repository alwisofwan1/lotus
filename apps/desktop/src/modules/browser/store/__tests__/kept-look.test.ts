import { beforeEach, expect, it, vi } from "vitest";

const HOME = "http://localhost:3000/";
const DEEP = "http://localhost:3000/deep";
const KEY = "lotus-browser-tabs-v1";
const load = async () => {
  vi.resetModules();
  return { ...(await import("../preview-tabs-store")), ...(await import("../pages")), ...(await import("@testing-library/react")) };
};
const settle = () => new Promise((done) => setTimeout(done, 50));
beforeEach(() => localStorage.clear());

it("keeps a page's size, zoom and home when the UI loads again", async () => {
  const before = await load();
  before.openAddress("c1", DEEP);
  // A browser on screen: from then on its tabs are kept.
  before.renderHook(() => before.usePreviewTabs("c1"));
  await settle();
  before.patchPage("c1", { home: HOME, view: { mode: "tablet", rotated: true, zoom: 1 } });
  window.dispatchEvent(new Event("pagehide"));

  const after = await load();
  expect(after.tabsOf("c1").tabs).toMatchObject([{ slot: "c1", url: DEEP }]);
  expect(after.pageOf("c1")).toMatchObject({ home: HOME, view: { mode: "tablet", rotated: true, zoom: 1 } });
});

it("leaves out a size or zoom Lotus cannot show", async () => {
  const page = { place: "chat", id: "c1", agent: false };
  const tab = (slot: string, view: unknown) => ({ slot, page, url: DEEP, title: null, view });
  localStorage.setItem(KEY, JSON.stringify({ c1: { page, on: "c1", next: 4, tabs: [tab("c1", { mode: "watch", rotated: false, zoom: 1 }), tab("c1-t2", { mode: "auto", rotated: false, zoom: 90 }), tab("c1-t3", { mode: "auto", zoom: 1.5 })] } }));
  const { tabsOf, pageOf } = await load();
  expect(tabsOf("c1").tabs).toHaveLength(3);
  expect(["c1", "c1-t2", "c1-t3"].map((slot) => pageOf(slot).view)).toEqual([
    { mode: "auto", rotated: false, zoom: 1 },
    { mode: "auto", rotated: false, zoom: 1 },
    { mode: "auto", rotated: false, zoom: 1.5 },
  ]);
});
