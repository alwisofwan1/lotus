"use client";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface InputGroupProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** Glyph before the text, decorative. */
  leading?: ReactNode;
  /** Controls after the text, inside the well (a submit button). */
  trailing?: ReactNode;
  /** Draws the error ring and sets `aria-invalid`. */
  invalid?: boolean;
  /** Class of the well, not of the input. */
  className?: string;
}

/**
 * A text input with a glyph and controls inside one field well (`.ui-input-group`). The well
 * draws the focus ring, so the input itself opts out of the Settings-wide outline through
 * `data-ring="group"` — without it the outline drew a second box inside the well.
 */
export const InputGroup = forwardRef<HTMLInputElement, InputGroupProps>(
  ({ leading, trailing, invalid, className, ...props }, ref) => (
    <div className={cn("ui-input-group", className)} data-invalid={invalid ? "" : undefined}>
      {leading ? (
        <span className="ui-input-group-leading" aria-hidden>
          {leading}
        </span>
      ) : null}
      <input ref={ref} className="ui-input-group-input" data-ring="group" aria-invalid={invalid || undefined} {...props} />
      {trailing}
    </div>
  ),
);
InputGroup.displayName = "InputGroup";

/** One quiet line under a field: a hint, or the reason a value was refused. */
export function FieldHint({ id, error, children }: { id?: string; error?: boolean; children: ReactNode }) {
  return (
    <p id={id} className="ui-field-hint" data-error={error ? "" : undefined} aria-live="polite">
      {children}
    </p>
  );
}
