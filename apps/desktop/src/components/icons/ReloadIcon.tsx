/**
 * Reload, as every Lotus browser bar draws it (Chat, Code, Canvas): one open arc and a small
 * solid arrowhead, chosen in `mockups/browser-unified-bar.html` (C2) over lucide's RotateCw for
 * reading cleaner at 13–15 px.
 *
 * `turn` counts clicks: each new value turns the icon once (`.ui-reload-turn`, off under
 * Reduce Motion). Leave it at 0 for no turn.
 */
export function ReloadIcon({ size = 15, turn = 0, className }: { size?: number; turn?: number; className?: string }) {
  return (
    <svg
      // A new key mounts a new element, which restarts the turn animation.
      key={turn}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      className={className ? `ui-reload ${className}` : "ui-reload"}
      data-turn={turn > 0 || undefined}
    >
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
      <path d="M18.9 3.9v4.2h-4.2z" fill="currentColor" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" />
    </svg>
  );
}
