import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { Eye, Ban } from "lucide-react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ChoiceCards } from "../choice-cards";
import { Chip } from "../chip";
import { FieldHint, InputGroup } from "../input-group";
import { TagInput } from "../tag-input";

/** The Settings-wide focus outline selector, without `:focus-visible` so jsdom can match it. */
function settingsOutlineSelector(): string {
  const css = readFileSync(resolve(process.cwd(), "src/styles/canvas/settings-modal.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selector = css.match(/(\.canvas-settings-surface :is\([^)]*\)[^{]*):focus-visible\s*\{\s*outline:/)?.[1];
  if (!selector) throw new Error("Settings focus outline rule not found");
  return selector.trim();
}

describe("InputGroup", () => {
  it("draws one focus ring: the Settings outline skips the input inside the well", () => {
    // Seen 2026-12-02: the outline drew a black box inside the add-a-site well, which has its own ring.
    const outline = settingsOutlineSelector();
    render(
      <div className="canvas-settings-surface">
        <InputGroup aria-label="Add a site" />
        <input aria-label="Plain" />
        <TagInput values={[]} label="Add a name" onAdd={() => {}} />
      </div>,
    );
    expect(screen.getByRole("textbox", { name: "Plain" }).matches(outline)).toBe(true);
    expect(screen.getByRole("textbox", { name: "Add a site" }).matches(outline)).toBe(false);
    expect(screen.getByRole("textbox", { name: "Add a name" }).matches(outline)).toBe(false);
  });

  it("marks an invalid value on the well and the input", () => {
    const { container } = render(<InputGroup aria-label="Site" invalid trailing={<button type="submit">Add</button>} />);
    expect(container.querySelector(".ui-input-group")).toHaveAttribute("data-invalid");
    expect(screen.getByRole("textbox", { name: "Site" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("says a refused value in the hint, as an error", () => {
    render(<FieldHint error>Not a site</FieldHint>);
    expect(screen.getByText("Not a site")).toHaveAttribute("data-error");
  });
});

describe("Chip", () => {
  it("removes with a named button, and a fixed chip has none", () => {
    let removed = 0;
    render(
      <>
        <Chip onRemove={() => (removed += 1)} removeLabel="Remove acme.dev">acme.dev</Chip>
        <Chip tone="fixed">localhost</Chip>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove acme.dev" }));
    expect(removed).toBe(1);
    expect(screen.getByText("localhost").closest(".ui-chip")).toHaveAttribute("data-tone", "fixed");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});

describe("ChoiceCards", () => {
  const OPTIONS = [
    { value: "off", icon: Ban, title: "Nothing", detail: "Cannot use it." },
    { value: "read", icon: Eye, title: "Read", detail: "Reads pages." },
  ] as const;

  function Harness() {
    const [value, setValue] = useState<"off" | "read">("off");
    return <ChoiceCards label="Access" options={OPTIONS} value={value} onChange={setValue} />;
  }

  it("is one radio group: a click picks, arrows move and pick, only the checked card is tabbable", () => {
    render(<Harness />);
    const nothing = screen.getByRole("radio", { name: "Nothing" });
    const read = screen.getByRole("radio", { name: "Read" });
    expect(nothing).toHaveAttribute("aria-checked", "true");
    expect(read).toHaveAccessibleDescription("Reads pages.");
    expect(read).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(nothing, { key: "ArrowRight" });
    expect(read).toHaveAttribute("aria-checked", "true");
    expect(read).toHaveFocus();
    fireEvent.click(nothing);
    expect(nothing).toHaveAttribute("aria-checked", "true");
  });
});
