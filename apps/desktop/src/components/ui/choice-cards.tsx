"use client";
import { useId, type KeyboardEvent } from "react";
import type { LucideIcon } from "lucide-react";

export interface ChoiceCardOption<T extends string> {
  value: T;
  icon: LucideIcon;
  title: string;
  detail: string;
}

interface ChoiceCardsProps<T extends string> {
  options: readonly ChoiceCardOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** Accessible name of the group. */
  label: string;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * A single choice shown as cards with a glyph, a title and one line of meaning: for a setting
 * whose options need explaining. A radio group: arrow keys move and pick, Tab enters at the
 * checked card. Skin: `.ui-choice*` in styles/ui-kit.css.
 */
export function ChoiceCards<T extends string>({ options, value, onChange, label }: ChoiceCardsProps<T>) {
  const id = useId();
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onChange(options[next].value);
    const card = event.currentTarget.parentElement?.children[next];
    if (card instanceof HTMLElement) card.focus();
  };
  return (
    <div className="ui-choice" role="radiogroup" aria-label={label}>
      {options.map(({ value: option, icon: Icon, title, detail }, index) => {
        const checked = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={title}
            aria-describedby={`${id}-${option}`}
            tabIndex={checked ? 0 : -1}
            className="ui-choice-card"
            onClick={() => onChange(option)}
            onKeyDown={(event) => move(event, index)}
          >
            <span className="ui-choice-dot" aria-hidden />
            <span className="ui-choice-icon" aria-hidden>
              <Icon size={14} />
            </span>
            <b>{title}</b>
            <small id={`${id}-${option}`}>{detail}</small>
          </button>
        );
      })}
    </div>
  );
}
