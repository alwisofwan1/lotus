"use client";
import { Download, RotateCcw } from "lucide-react";
import { useUpdateOffers } from "../hooks/useUpdateOffers";

/**
 * Title-bar update control of Chat and Code (after bb): one quiet ring, empty when there is nothing to
 * do. Left half restarts into a downloaded Lotus build; right half names the CLI updates and opens
 * Settings › Updates. The Canvas draws the same offers in its own material (CanvasUpdateButton).
 */
export function UpdatePill() {
  const { app, cli } = useUpdateOffers();
  if (!app && !cli) return null;

  return (
    <span className="inline-flex h-[26px] items-center rounded-full border border-(--border-sub) ds-t-meta text-(--fg-muted)">
      {app ? (
        <button type="button" className={APP_HALF} onClick={app.install} disabled={app.installing} aria-label={app.label} title={app.title}>
          <RotateCcw size={12} className={app.installing ? "animate-spin" : undefined} aria-hidden />
          {app.installing ? "Restarting…" : "Restart to update"}
          {app.version ? <span className="font-mono tabular-nums opacity-70">{app.version}</span> : null}
          {/* one-shot attention ping so the pill is noticed when it appears, then stays still */}
          <span className="relative ml-0.5 flex h-1.5 w-1.5" aria-hidden>
            <span className="absolute inset-0 rounded-full bg-(--accent-fg) opacity-60 motion-safe:animate-[ping_1.2s_ease-out_3]" />
            <span className="relative h-1.5 w-1.5 rounded-full bg-(--accent-fg)" />
          </span>
        </button>
      ) : null}
      {app && cli ? <span className="h-3 w-px bg-(--border-sub)" aria-hidden /> : null}
      {cli ? (
        <button type="button" className={HALF} onClick={cli.open} aria-label={cli.label} title={cli.label}>
          {cli.state === "running" ? (
            <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-(--border-sub) border-t-(--accent)" aria-hidden />
          ) : cli.state === "failed" ? (
            <span className="h-1.5 w-1.5 rounded-full bg-(--ds-danger)" aria-hidden />
          ) : (
            <Download size={13} aria-hidden />
          )}
          {cli.text}
        </button>
      ) : null}
    </span>
  );
}

const HALF =
  "inline-flex h-full items-center gap-1.5 rounded-full px-2.5 font-medium transition-colors hover:bg-(--bg-hover) hover:text-(--fg) disabled:opacity-60";
/** The app restart is the one action that needs noticing: filled accent, not the quiet ring. */
const APP_HALF =
  "inline-flex h-full items-center gap-1.5 rounded-full bg-(--accent) px-2.5 font-medium text-(--accent-fg) transition-[filter] hover:brightness-110 disabled:opacity-60";
