import { Globe, MousePointerClick, Quote, X } from "lucide-react";

import { addressHint, pickPlace, type SentPick } from "../domain/preview";

/** "localhost:3000/orders": the address without its scheme; a file as its path. */
const shownAddress = (url: string) =>
  /^file:/i.test(url) ? addressHint(url) : url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

// "Ask about this page" (#377): the page the Preview shows and the text selected on it, as chips —
// in the composer with ×, in a sent message without.

export function PageChips({
  page,
  selected,
  onRemovePage,
  onRemoveSelection,
  className,
}: {
  page: { url: string | null; title: string | null } | null;
  selected: string | null;
  onRemovePage?: () => void;
  onRemoveSelection?: () => void;
  /** The Code composer adds its own spacing class. */
  className?: string;
}) {
  if (!page?.url && !selected) return null;
  const Item = onRemovePage || onRemoveSelection ? "li" : "span";
  return (
    <ul className={className ? `chat-picks chat-page-chips ${className}` : "chat-picks chat-page-chips"} aria-label="About this page">
      {page?.url && (
        <Item className="chat-pick chat-page-chip" title={page.url}>
          <span className="chat-pick-thumb" aria-hidden>
            <Globe size={13} />
          </span>
          <span className="chat-pick-text">
            <span className="chat-pick-label">
              <span>{page.title || shownAddress(page.url)}</span>
            </span>
            <span className="chat-pick-where">{shownAddress(page.url)}</span>
          </span>
          {onRemovePage && (
            <button type="button" className="chat-pick-x" aria-label="Remove this page" onClick={onRemovePage}>
              <X size={13} aria-hidden />
            </button>
          )}
        </Item>
      )}
      {selected && (
        <Item className="chat-pick chat-page-chip" data-kind="selection">
          <span className="chat-pick-thumb" aria-hidden>
            <Quote size={13} />
          </span>
          <span className="chat-pick-text">
            <span className="chat-pick-label">
              <span>“{selected}”</span>
            </span>
            <span className="chat-pick-where">Selected on the page</span>
          </span>
          {onRemoveSelection && (
            <button type="button" className="chat-pick-x" aria-label="Remove the selection" onClick={onRemoveSelection}>
              <X size={13} aria-hidden />
            </button>
          )}
        </Item>
      )}
    </ul>
  );
}

/** An element picked before notes were numbered, in a sent message. */
export function PickChip({ pick }: { pick: SentPick }) {
  return (
    <span className="chat-pick" title={`${pick.url}\n${pick.selector}`}>
      <span className="chat-pick-thumb" aria-hidden>
        <MousePointerClick size={13} />
      </span>
      <span className="chat-pick-text">
        <span className="chat-pick-label">
          <code>{pick.tag}</code>
          {pick.text && <span>{pick.text}</span>}
        </span>
        <span className="chat-pick-where">
          {pickPlace(pick)} · {pick.selector}
        </span>
      </span>
    </span>
  );
}
