"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { machineFromLocation } from "../services/machine";
import { projectDisplayName, tildify } from "../services/recent-projects";

interface Props {
  project: CodeCanvasProjectMeta | null;
  home: string | null;
  /** Memory and Settings. */
  tools: ReactNode;
  onRename?: (projectId: string, alias: string | null) => void;
  onCopyPath?: (projectId: string) => void;
  /** Asks first; the panel shows the question in this place. */
  onClose: (projectId: string) => void;
  /** Hand the keyboard back to the search field. */
  onDone: () => void;
}

/**
 * The top of the project menu: the project on screen, its tools, and what can be done to it.
 *
 * occlusion-exempt: its small menu opens inside CanvasProjectPanel, which holds the occluder.
 */
export function CanvasProjectHead({ project, home, tools, onRename, onCopyPath, onClose, onDone }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  // Removing the focused field blurs it, and that blur must not save what Escape just dropped.
  const renaming = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  const name = project ? projectDisplayName(project) : "";

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !moreRef.current?.contains(target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  const pick = (action: () => void) => {
    setMenuOpen(false);
    action();
  };
  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      setMenuOpen(false);
      moreRef.current?.focus({ preventScroll: true });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  const startRename = () => {
    renaming.current = true;
    setDraft(name);
  };
  const endRename = (save: boolean) => {
    if (!renaming.current) return;
    renaming.current = false;
    if (project && save && draft !== null && draft.trim() !== name) onRename?.(project.id, draft.trim() || null);
    setDraft(null);
    onDone();
  };

  return (
    <div className="canvas-project-head">
      <div className="canvas-project-now">
        {project ? (
          <>
            {draft === null ? <strong title={name}>{name}</strong> : (
              <input
                className="canvas-project-rename"
                aria-label="Project name"
                data-own-escape
                autoFocus
                value={draft}
                onFocus={(event) => event.target.select()}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => endRename(true)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                  event.preventDefault();
                  event.stopPropagation();
                  endRename(event.key === "Enter");
                }}
              />
            )}
            <span title={project.rootDir}>{machineFromLocation(project.location) ? project.rootDir : tildify(project.rootDir, home)}</span>
          </>
        ) : null}
      </div>
      <div className="canvas-project-tools">
        {tools}
        {project ? (
          <button
            ref={moreRef}
            type="button"
            className="canvas-project-tool"
            aria-label="More project actions"
            title="More"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreHorizontal size={15} strokeWidth={1.9} aria-hidden />
          </button>
        ) : null}
      </div>
      {project && menuOpen ? (
        <div ref={menuRef} className="canvas-project-more" role="menu" aria-label={`${name} actions`} onKeyDown={onMenuKeyDown}>
          {onRename ? <button type="button" role="menuitem" onClick={() => pick(startRename)}>Rename</button> : null}
          {onCopyPath ? <button type="button" role="menuitem" onClick={() => pick(() => { onCopyPath(project.id); onDone(); })}>Copy path</button> : null}
          <button type="button" role="menuitem" data-danger onClick={() => pick(() => onClose(project.id))}>Close project…</button>
        </div>
      ) : null}
    </div>
  );
}
