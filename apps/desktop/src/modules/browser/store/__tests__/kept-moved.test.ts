import { beforeEach, expect, it, vi } from "vitest";

const FORM = "http://localhost:3000/form";
const KEY = "lotus-browser-tabs-v1";
const load = async () => {
  vi.resetModules();
  return { ...(await import("../preview-tabs-store")), ...(await import("../../domain/page-id")) };
};
beforeEach(() => localStorage.clear());

it("a moved page is in its new place after Lotus starts again, and its old place has a name of its own", async () => {
  const before = await load();
  before.codeSlot("p1");
  before.openAddress("c1", FORM);
  const { keepTabs } = await import("../kept-tabs");
  expect(before.moveTab("c1", "code-p1")).toBe(true);
  keepTabs(new Map(["c1", "code-p1"].map((it) => [it, before.tabsOf(it)])), () => ({ url: null, title: "Form", view: null, home: null }));
  expect(Object.keys(JSON.parse(localStorage.getItem(KEY)!))).toEqual(["code-p1"]);

  const after = await load();
  // The chat says its name before the tabs are read.
  after.chatSlot("c1");
  expect(after.tabsOf("code-p1")).toMatchObject({ on: "c1", tabs: [{ slot: "c1", url: FORM }] });
  expect(after.browserOfSlot("c1")).toBe("code-p1");
  expect(after.tabsOf("c1").tabs).toEqual([{ slot: "c1-t2", url: null }]);
  expect(after.tabsOf("c1").on).toBe("c1-t2");
});
