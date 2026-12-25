import { describe, expect, it } from "vitest";

import { pageChip, selectionToAdd, splitPage, withPage } from "../page-context";

const ORDERS = { url: "http://localhost:3000/orders", title: "Orbit · Orders" };

describe("pageChip", () => {
  it("shows the page the Preview shows", () => {
    expect(pageChip(ORDERS, { dismissed: null, sent: null })).toEqual(ORDERS);
  });
  it("shows nothing without a shown page", () => {
    expect(pageChip(null, { dismissed: null, sent: null })).toBeNull();
  });
  it("stays away from a page removed with ×, or already sent, until the page changes", () => {
    expect(pageChip(ORDERS, { dismissed: ORDERS.url, sent: null })).toBeNull();
    expect(pageChip(ORDERS, { dismissed: null, sent: ORDERS.url })).toBeNull();
    expect(pageChip({ url: "http://localhost:3000/orders/7", title: "Order 7" }, { dismissed: ORDERS.url, sent: ORDERS.url })).toEqual({
      url: "http://localhost:3000/orders/7",
      title: "Order 7",
    });
  });
});

describe("withPage / splitPage", () => {
  it("puts the page and the selection before the message, and reads them back", () => {
    const sent = withPage("why overdue?", ORDERS, 'Pending "payment"');
    expect(sent).toBe('<on-page url="http://localhost:3000/orders" title="Orbit · Orders" selected="Pending &quot;payment&quot;" />\n\nwhy overdue?');
    expect(splitPage(sent)).toEqual({ page: { url: ORDERS.url, title: ORDERS.title, selected: 'Pending "payment"' }, text: "why overdue?" });
  });
  it("sends a selection without the page chip, and nothing at all without either", () => {
    expect(splitPage(withPage("hi", null, "a line"))).toEqual({ page: { url: null, title: null, selected: "a line" }, text: "hi" });
    expect(withPage("hi", null, null)).toBe("hi");
    expect(splitPage("hi")).toEqual({ page: null, text: "hi" });
  });
  it("survives a title that looks like the end of the line", () => {
    expect(splitPage(withPage("hi", { url: "http://a.test/", title: "a /> b" }, null))).toEqual({ page: { url: "http://a.test/", title: "a /> b", selected: null }, text: "hi" });
  });
  it("keeps what comes after it, picks and quotes included", () => {
    const sent = withPage("<picked-elements>\n</picked-elements>\n\nhi", ORDERS, null);
    expect(splitPage(sent).text).toBe("<picked-elements>\n</picked-elements>\n\nhi");
  });
});

describe("selectionToAdd", () => {
  it("takes a new selection, but not the one just sent, nor nothing", () => {
    expect(selectionToAdd("ready", null)).toBe("ready");
    expect(selectionToAdd("ready", "ready")).toBeNull();
    expect(selectionToAdd("status 404", "ready")).toBe("status 404");
    expect(selectionToAdd("", null)).toBeNull();
  });
});
