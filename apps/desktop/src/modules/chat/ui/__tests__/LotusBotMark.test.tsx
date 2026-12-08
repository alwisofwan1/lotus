import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  soul: { name: "LotusBot", avatar: null as string | null, body: "" },
  railChanged: [] as (() => void)[],
}));

vi.mock("@/modules/chat/runtime/chat-runtime-client", () => ({
  getLotusBotSoul: vi.fn(async () => ({ soul: { ...client.soul }, bytes: 0, cap: 4096 })),
  onChatRailChange: (handler: () => void) => {
    client.railChanged.push(handler);
    return () => {};
  },
}));

import { LotusBotMark, useLotusBotAvatar } from "../LotusBotMark";

function Probe() {
  return <LotusBotMark text={useLotusBotAvatar(true)} />;
}

beforeEach(() => {
  client.soul = { name: "LotusBot", avatar: null, body: "" };
  client.railChanged = [];
});

describe("LotusBot's avatar (#383)", () => {
  it("draws the initial, then the emoji picked in Settings once the rail says something changed", async () => {
    const { container } = render(<Probe />);
    expect(await screen.findByText("L")).toBeInTheDocument();

    client.soul = { name: "Jarvis", avatar: "🦉", body: "" };
    await act(async () => client.railChanged.forEach((h) => h()));
    expect(await screen.findByText("🦉")).toBeInTheDocument();

    client.soul = { name: "Jarvis", avatar: null, body: "" };
    await act(async () => client.railChanged.forEach((h) => h()));
    expect(await screen.findByText("J")).toBeInTheDocument();
    expect(container.querySelector(".chat-lotusbot-mark")).not.toBeNull();
  });
});
