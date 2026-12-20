"use client";
import type { ReactNode } from "react";
import { Search, X } from "lucide-react";

export interface DockChip {
  id: string;
  label: string;
  onRemove: () => void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Active filters, shown as removable chips before the text. */
  chips?: readonly DockChip[];
  /** Right end: the add-filter button or menu. */
  trailing?: ReactNode;
  /** ↓ from the field moves into the list. */
  onArrowDown?: () => void;
}

/**
 * The one search row of a Dock app. Filters are chips inside it, so search and filter read as one
 * question ("Open · Assignee: me · login") instead of three toolbars.
 */
export function DockFind({ value, onChange, placeholder, chips = [], trailing, onArrowDown }: Props) {
  return (
    <div className="dock-find">
      <Search size={14} strokeWidth={1.9} aria-hidden className="dock-find-icon" />
      {chips.map((chip) => (
        <span key={chip.id} className="dock-chip">
          {chip.label}
          <button type="button" aria-label={`Remove filter ${chip.label}`} onClick={chip.onRemove}>
            <X size={11} strokeWidth={2.2} aria-hidden />
          </button>
        </span>
      ))}
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Backspace" && !value && chips.length) chips[chips.length - 1].onRemove();
          if (event.key === "ArrowDown" && onArrowDown) {
            event.preventDefault();
            onArrowDown();
          }
        }}
      />
      {trailing}
    </div>
  );
}
