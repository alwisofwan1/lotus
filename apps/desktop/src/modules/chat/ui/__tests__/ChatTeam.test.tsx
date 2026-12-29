import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatThread } from "../../runtime/chat-runtime-client";
import type { TeamAgent } from "../../domain/team";
import { ChatTeam } from "../ChatTeam";

const stop = vi.hoisted(() => vi.fn());
vi.mock("../../runtime/chat-runtime-client", () => ({ stopDelegatedChat: (...args: unknown[]) => stop(...args) }));

const agent = (id: string, state: TeamAgent["state"]): TeamAgent => ({ state, thread: { id, title: `Task ${id}`, turnStartedAt: null } as ChatThread });
const line = () => screen.getByRole("button", { expanded: undefined, name: /working|need/ });

describe("ChatTeam", () => {
  beforeEach(() => {
    stop.mockReset().mockResolvedValue(undefined);
  });

  it("draws nothing without a team", () => {
    expect(render(<ChatTeam leadId="lead" team={[]} onOpen={vi.fn()} />).container.firstChild).toBeNull();
  });

  it("is one line until clicked, then opens and stops one agent", () => {
    const onOpen = vi.fn();
    render(<ChatTeam leadId="lead" team={[agent("a", "working"), agent("b", "done")]} onOpen={onOpen} />);
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(line());
    fireEvent.click(screen.getByRole("button", { name: "Open Task b" }));
    expect(onOpen).toHaveBeenCalledWith("b");
    expect(screen.queryByRole("button", { name: "Stop Task b" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop Task a" }));
    expect(stop).toHaveBeenCalledWith("lead", "a");
  });

  it("opens by itself when an agent needs the user, and stays closed once the user closed it", () => {
    const team = [agent("a", "needsYou")];
    const { rerender } = render(<ChatTeam leadId="lead" team={team} onOpen={vi.fn()} />);
    expect(screen.getByRole("list")).toBeTruthy();
    fireEvent.click(line());
    rerender(<ChatTeam leadId="lead" team={[...team]} onOpen={vi.fn()} />);
    expect(screen.queryByRole("list")).toBeNull();
    rerender(<ChatTeam leadId="lead" team={[...team, agent("b", "needsYou")]} onOpen={vi.fn()} />);
    expect(screen.getByRole("list")).toBeTruthy();
  });

  it("says when a stop failed", async () => {
    stop.mockImplementation(() => Promise.reject(new Error("no chat a")));
    render(<ChatTeam leadId="lead" team={[agent("a", "needsYou")]} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop Task a" }));
    expect((await screen.findByRole("alert")).textContent).toContain("no chat a");
  });
});
