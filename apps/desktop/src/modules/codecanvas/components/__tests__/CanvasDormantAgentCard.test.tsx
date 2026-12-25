import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CanvasDormantAgentCard, type CanvasDormantAgentCardProps } from "../sessions/CanvasDormantAgentCard";
import { resolveRunnerVisualIdentity } from "../../services/runner-visual-identity";

const show = (props: Partial<CanvasDormantAgentCardProps> = {}) => {
  const onResume = vi.fn();
  const onGone = vi.fn();
  render(<CanvasDormantAgentCard name="Mio" identity={resolveRunnerVisualIdentity({ runner: "claude" })} step="asleep" onResume={onResume} onGone={onGone} {...props} />);
  return { onResume, onGone };
};

/** jsdom has no CSS animations, so React listens there for the prefixed name. */
const endAnimation = (element: Element) => fireEvent(element, new Event("webkitAnimationEnd", { bubbles: true }));

describe("CanvasDormantAgentCard", () => {
  // It must not read as an agent that is only quiet.
  it("says the agent is not running, with the last thing it said in plain text", () => {
    show({ preview: "`localhost:3001` is **open**." });
    expect(screen.getByRole("status")).toHaveTextContent("Mio is asleep");
    expect(screen.getByText("localhost:3001 is open.")).toBeInTheDocument();
  });

  it("tells a reply still being read from one that is not there", () => {
    show({ loadingPreview: true });
    expect(screen.getByLabelText("Reading the last reply")).toBeInTheDocument();
    show();
    expect(screen.getByText(/conversation is saved/)).toBeInTheDocument();
  });

  it("wakes the agent only when asked, and only once", () => {
    const { onResume } = show();
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalledOnce();
  });

  it("stays while the agent starts, then leaves when its own fade ends", () => {
    const waking = show({ step: "waking" });
    expect(screen.getByRole("status")).toHaveTextContent("Waking Mio…");
    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
    endAnimation(screen.getByTestId("dormant-agent-card"));
    expect(waking.onGone).not.toHaveBeenCalled();
  });

  it("is removed after the fade, not after the ring's animation", () => {
    const { onGone } = show({ step: "awake" });
    const card = screen.getByTestId("dormant-agent-card");
    endAnimation(card.querySelector("svg")!);
    expect(onGone).not.toHaveBeenCalled();
    endAnimation(card);
    expect(onGone).toHaveBeenCalledOnce();
  });
});
