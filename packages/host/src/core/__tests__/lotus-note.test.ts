import { describe, expect, it } from "vitest";
import { agentNameNote, stripLotusNote, withLotusNote } from "../lotus-note.js";

describe("lotus note", () => {
  it("tells a name once, and again only when it changes", () => {
    expect(agentNameNote(undefined, "Kai")).toBe("Your name in Lotus is Kai. The user may call you by it.");
    expect(agentNameNote("Kai", "Kai")).toBeUndefined();
    expect(agentNameNote("Kai", "Juno")).toBe("Your name is now Juno; you were Kai.");
    expect(agentNameNote("Kai", undefined)).toBeUndefined();
    expect(agentNameNote(undefined, "  ")).toBeUndefined();
  });

  it("wraps a note ahead of the text and leaves text alone without one", () => {
    expect(withLotusNote("hi", "Your name is Kai.")).toBe("<lotus-instructions>\nYour name is Kai.\n</lotus-instructions>\n\nhi");
    expect(withLotusNote("hi", undefined)).toBe("hi");
  });

  it("strips the note the agent echoes back, so the chat shows what the user typed", () => {
    expect(stripLotusNote(withLotusNote("hi\nthere", "Your name is Kai."))).toBe("hi\nthere");
    expect(stripLotusNote("say <lotus-instructions> literally")).toBe("say <lotus-instructions> literally");
  });
});
