"use client";
import { CircleAlert, Download, LoaderCircle, RotateCcw } from "lucide-react";
import { useUpdateOffers } from "@/modules/lotus-settings/hooks/useUpdateOffers";

/**
 * "Restart to update" in the Top Bar (mockups/canvas-update-button.html, A), left of the Dock. The same
 * offers as Chat and Code (UpdatePill), drawn in the canvas theme. `compact` is the form for a Space
 * in Focus: one word, and glass, so "Add" stays the only filled control. A narrow window shortens the
 * words by itself (canvas-frame-switcher.css).
 */
export function CanvasUpdateButton({ compact = false }: { compact?: boolean }) {
  const { app, cli } = useUpdateOffers();
  if (!app && !cli) return null;
  const CliIcon = cli?.state === "running" ? LoaderCircle : cli?.state === "failed" ? CircleAlert : Download;
  return (
    <div className="canvas-update" data-compact={compact || undefined}>
      {cli ? (
        <div className="canvas-topnav">
          <button type="button" className="canvas-update-cli" data-state={cli.state} onClick={cli.open} aria-label={cli.label} title={cli.label}>
            <CliIcon size={14} strokeWidth={1.8} aria-hidden />
            <span className="canvas-update-long">{cli.text}</span>
            <span className="canvas-update-short">{cli.count}</span>
          </button>
        </div>
      ) : null}
      {app ? (
        <button type="button" className={compact ? "canvas-update-app canvas-topnav" : "canvas-update-app"} onClick={app.install} disabled={app.installing} aria-label={app.label} title={app.title}>
          <RotateCcw size={14} strokeWidth={1.8} aria-hidden />
          {app.installing ? <span>Restarting…</span> : (
            <>
              <span className="canvas-update-long">Restart to update</span>
              <span className="canvas-update-short">Update</span>
            </>
          )}
          {app.version ? <span className="canvas-update-version canvas-update-long">{app.version}</span> : null}
        </button>
      ) : null}
    </div>
  );
}
