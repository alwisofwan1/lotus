"use client";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export type ChipTone = "default" | "danger" | "fixed";

interface ChipProps {
  children: ReactNode;
  /** A small glyph or monogram before the text. */
  leading?: ReactNode;
  /** `danger`: a value that is wrong; `fixed`: a value the user cannot change. */
  tone?: ChipTone;
  /** Shows the × button. */
  onRemove?: () => void;
  /** Accessible name of the × button. */
  removeLabel?: string;
  /** Plays the leave animation (the caller removes it after). */
  leaving?: boolean;
  title?: string;
  as?: "span" | "li";
}

/** One value as a chip, with an optional ×. Skin: `.ui-chip` in styles/ui-kit.css. */
export function Chip({ children, leading, tone = "default", onRemove, removeLabel, leaving, title, as: Tag = "span" }: ChipProps) {
  return (
    <Tag
      className="ui-chip"
      data-tone={tone === "default" ? undefined : tone}
      data-leading={leading ? "" : undefined}
      data-static={onRemove ? undefined : ""}
      data-leaving={leaving ? "" : undefined}
      title={title}
    >
      {leading ? (
        <span className="ui-chip-lead" aria-hidden>
          {leading}
        </span>
      ) : null}
      {children}
      {onRemove ? (
        <button type="button" className="ui-chip-x" aria-label={removeLabel} onClick={onRemove}>
          <X size={11} />
        </button>
      ) : null}
    </Tag>
  );
}

/** A letter on a small square, standing in for a site icon. */
export function ChipMonogram({ children }: { children: ReactNode }) {
  return <span className="ui-chip-mono">{children}</span>;
}
