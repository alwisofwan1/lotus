import { describe, expect, it } from "vitest";

import { splitPage, withPage } from "../page-context";
import { addressName, addTab, agentColour, agentIn, agentSlot, chatOfSlot, closeTab, firstTabs, goTo, isAgentSlot, openIn, select } from "../preview-tabs";

const CHAT = "0a1b-22";
const PRICING = "http://localhost:5173/pricing";
const CHECKOUT = "http://localhost:5173/checkout";
const slots = (all: { tabs: { slot: string }[] }) => all.tabs.map((tab) => tab.slot);

describe("preview tabs", () => {
  it("leads every tab back to its chat, and leaves a Code pane alone", () => {
    for (const tab of [CHAT, `${CHAT}-agent`, `${CHAT}-t2`, `${CHAT}-t13`]) expect(chatOfSlot(tab)).toBe(CHAT);
    expect(chatOfSlot("code-my-agent")).toBe("code-my-agent");
    expect(isAgentSlot("code-my-agent")).toBe(false);
  });

  it("never puts the agent's page over the human's", () => {
    const mine = openIn(firstTabs(CHAT), CHAT, PRICING);
    const both = agentIn(mine, CHAT, CHECKOUT);
    expect(both.on).toBe(CHAT);
    expect(both.tabs).toEqual([{ slot: CHAT, url: PRICING }, { slot: agentSlot(CHAT), url: CHECKOUT }]);
  });

  it("shows the agent's page at once when the human had nothing open", () => {
    const only = agentIn(firstTabs(CHAT), CHAT, null);
    expect(slots(only)).toEqual([agentSlot(CHAT)]);
    expect(only.on).toBe(agentSlot(CHAT));
    // A tab the human just made is not taken away under their hands.
    expect(agentIn(addTab(openIn(firstTabs(CHAT), CHAT, PRICING), CHAT), CHAT, CHECKOUT).on).toBe(`${CHAT}-t2`);
  });

  it("opens an address from the chat in the human's own tab", () => {
    const both = select(agentIn(openIn(firstTabs(CHAT), CHAT, PRICING), CHAT, CHECKOUT), agentSlot(CHAT));
    const next = openIn(both, CHAT, "https://example.com/");
    expect(next.on).toBe(CHAT);
    expect(next.tabs[1].url).toBe(CHECKOUT);
    const alone = openIn(agentIn(firstTabs(CHAT), CHAT, CHECKOUT), CHAT, PRICING);
    expect(slots(alone)).toEqual([agentSlot(CHAT), `${CHAT}-t2`]);
  });

  it("shows the next tab when one closes, and an empty one after the last", () => {
    const three = goTo(addTab(agentIn(openIn(firstTabs(CHAT), CHAT, PRICING), CHAT, CHECKOUT), CHAT), `${CHAT}-t2`, PRICING);
    expect(closeTab(three, CHAT, `${CHAT}-t2`).on).toBe(agentSlot(CHAT));
    expect(closeTab(three, CHAT, CHAT).on).toBe(`${CHAT}-t2`);
    const last = closeTab(openIn(firstTabs(CHAT), CHAT, PRICING), CHAT, CHAT);
    expect(last.tabs).toEqual([{ slot: `${CHAT}-t2`, url: null }]);
  });

  it("names a page by its address, and an agent by the colour Rust gives it", () => {
    expect(addressName(PRICING)).toBe("pricing");
    expect(addressName("https://example.com/")).toBe("example.com");
    expect(addressName(null)).toBe("New tab");
    expect(agentColour("Nami")).toMatch(/^#/);
  });

  it("tells the agent which browser the human's page is in", () => {
    const text = withPage("What is wrong here?", { url: PRICING, title: "Pricing", target: "lotus-browser-embed-main--c1" }, null);
    expect(text).toContain('target="lotus-browser-embed-main--c1"');
    expect(splitPage(text)).toEqual({ page: { url: PRICING, title: "Pricing", selected: null }, text: "What is wrong here?" });
  });
});
