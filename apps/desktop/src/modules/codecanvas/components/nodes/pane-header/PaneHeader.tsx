"use client";
import type { CSSProperties, ReactNode } from "react";
import { PaneGrip } from "../PaneGrip";

/**
 * The Pane Header kit (mockups/canvas-pane-header.html): ONE row anatomy for every pane kind.
 *
 *   [grip] [identity: mark + name] [context chips] ··· [status] [actions]
 *
 * Its look lives in styles/canvas/pane-header.css and reads only the `--ph-*` tokens there, which
 * derive from the canvas theme (`--canvas-text`, the chrome glass), never from the app theme
 * (`--ds-*`). A pane kind fills slots; it does not restyle the row.
 */

/** What the status pill says. Absent = nothing is happening, and the row stays quiet. */
export type PaneStatusTone = "working" | "starting" | "needs-you" | "error";

export interface PaneStatus {
  tone: PaneStatusTone;
  label: string;
}

export interface PaneHeaderProps {
  /** Extra class names the pane kind's own code and tests key off (e.g. `canvas-persona-header`). */
  className?: string;
  /** The vendor brand (runner-visual-identity) — tints the mark, and the status when the brand has a hue. */
  brand?: string;
  mark: ReactNode;
  name: ReactNode;
  /** Quiet chips after a hairline: account, model, cwd, branch, url. */
  context?: ReactNode;
  status?: PaneStatus | null;
  actions: ReactNode;
  /** Rendered last, outside the row's flow (a headline line, a menu). */
  children?: ReactNode;
  dataAttrs?: Record<`data-${string}`, string | undefined>;
  testId?: string;
}

export function PaneHeader({
  className,
  brand,
  mark,
  name,
  context,
  status,
  actions,
  children,
  dataAttrs,
  testId,
}: PaneHeaderProps) {
  return (
    <div
      className={className ? `pane-header ${className}` : "pane-header"}
      data-brand={brand}
      data-status={status?.tone}
      data-testid={testId}
      {...dataAttrs}
    >
      <PaneGrip />
      <div className="ph-id">
        {mark}
        {name}
      </div>
      {context ? <div className="ph-ctx">{context}</div> : null}
      <span className="ph-space" aria-hidden />
      {status ? (
        <span className="ph-status" data-tone={status.tone} role="status">
          <i aria-hidden />
          {status.label}
        </span>
      ) : null}
      <div className="ph-act" data-drag-handle="false">
        {actions}
      </div>
      {children}
    </div>
  );
}

export interface PaneMarkProps {
  /** A vendor brand: the mark is its logo as a mask, filled with the brand's colour. */
  brand?: string;
  logoSrc?: string | null;
  /** Draw a multi-colour logo as-is instead of as a brand-filled mask. */
  fullColor?: boolean;
  /** A glyph or icon for a pane with no vendor (terminal, browser, note, a custom CLI). */
  children?: ReactNode;
  label: string;
  title?: string;
  className?: string;
  dataAttrs?: Record<`data-${string}`, string | undefined>;
}

export function PaneMark({ brand, logoSrc, fullColor, children, label, title, className, dataAttrs }: PaneMarkProps) {
  const style = logoSrc ? ({ "--ph-logo": `url("${logoSrc}")` } as CSSProperties) : undefined;
  return (
    <span
      className={className ? `ph-mark ${className}` : "ph-mark"}
      data-brand={brand}
      data-logo={logoSrc ? (fullColor ? "full" : "mask") : undefined}
      style={style}
      role="img"
      aria-label={label}
      title={title ?? label}
      {...dataAttrs}
    >
      {logoSrc ? null : children}
    </span>
  );
}
