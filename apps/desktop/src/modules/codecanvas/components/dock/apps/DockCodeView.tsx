"use client";
import { useRef, useState, type KeyboardEvent } from "react";
import { Code2, FileCode2, Folder, SquareArrowOutUpRight } from "lucide-react";
import type { WorkbenchTab } from "@/modules/codespace/components/types";
import { fileName } from "@/modules/codespace/services/workbench-paths";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import { CodeDockApp, type CodeDockAppProps, type CodeDockFrameParts } from "../../CodeDockApp";
import { DockAppFrame, DockStatus } from "../DockAppFrame";
import { DockFind } from "../DockFind";
import { DockEmpty, DockGroup, DockRow, focusFirstDockRow } from "../DockList";
import { DockScope } from "../DockScope";

export type DockCodeViewProps = Omit<CodeDockAppProps, "frame">;

const RECENT_SHOWN = 8;

/**
 * Code in the one Dock frame. The list is what the old side column held — the files open in tabs
 * and "Changed by this board" — plus recent files; opening one slides the editor over the list,
 * and Back returns. The editor is CodeSpace's Workbench as CodeDockApp draws it (tabs, banners,
 * save, LSP, Send to thread), handed over through its `frame` prop, not rewritten.
 * The find row filters the list; Enter (or ⌘P) searches the whole project with the quick open.
 */
export function DockCodeView(props: DockCodeViewProps) {
  if (!props.rootDir) {
    return (
      <div className="dock-small dock-code">
        <DockAppFrame title="Code">
          <DockEmpty icon={<Code2 size={22} strokeWidth={1.6} />} title="Open a project on this board to edit its files." />
        </DockAppFrame>
      </div>
    );
  }
  return <CodeDockApp {...props} frame={CodeFrame} />;
}

function tabLabel(tab: WorkbenchTab): { title: string; path?: string } {
  if (tab.kind === "file" || tab.kind === "diff") return { title: tab.kind === "diff" ? `${fileName(tab.filePath)} (compare)` : fileName(tab.filePath), path: tab.filePath };
  if (tab.kind === "commit") return { title: tab.subject ?? tab.sha.slice(0, 7) };
  return { title: "Git graph" };
}

function relative(rootDir: string, path: string): string {
  const root = rootDir.replace(/\/+$/, "");
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

function CodeFrame({ parts }: { parts: CodeDockFrameParts }) {
  const shortcut = useFormatShortcut();
  const [query, setQuery] = useState("");
  // The editor shows while a tab is open and nothing was opened since Back; null: shown.
  const [backAt, setBackAt] = useState<number | null>(parts.openSeq);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { projectName, rootDir, changed, tabs, activeTabId, recent, openAt, openSeq, openGoToFile, showBoardTarget, openedFrom, onShowOnBoard, onOpenFileFromAgent } = parts;
  const showing = parts.hasEditor && (backAt === null || openSeq > backAt);

  const needle = query.trim().toLowerCase();
  const matches = (path: string) => !needle || relative(rootDir, path).toLowerCase().includes(needle);
  const openTabs = tabs.filter((tab) => {
    const { title, path } = tabLabel(tab);
    return path ? matches(path) : !needle || title.toLowerCase().includes(needle);
  });
  const changedRows = changed.filter((row) => matches(row.path));
  const known = new Set([...changed.map((row) => row.path), ...tabs.flatMap((tab) => ("filePath" in tab ? [tab.filePath] : []))]);
  const recentRows = recent.filter((file) => !known.has(file.path) && matches(file.path)).slice(0, RECENT_SHOWN);

  const onFindKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    openGoToFile(query.trim());
  };

  const status = [`${projectName}`, `${changed.length} changed by this board`, openedFrom ? `opened from ${fileName(openedFrom)} on the board` : ""].filter(Boolean).join(" · ");

  return (
    <div className="dock-small dock-code" ref={rootRef}>
      <DockAppFrame
        title="Code"
        scope={
          <DockScope
            label={projectName}
            selectedId={rootDir}
            sections={[{ title: "This board's folder", items: [{ id: rootDir, label: rootDir, icon: <Folder size={13} strokeWidth={1.9} />, onSelect: () => {} }] }]}
          />
        }
        find={
          <div className="dock-code-find" onKeyDown={onFindKeyDown}>
            <DockFind
              value={query}
              onChange={setQuery}
              placeholder="Filter files · ↵ searches the project"
              onArrowDown={() => focusFirstDockRow(rootRef.current?.querySelector(".dock-find") ?? null)}
              trailing={
                <button type="button" className="dock-code-goto" onClick={() => openGoToFile(query.trim())} title={`Go to file (${shortcut("⌘P")})`}>
                  Go to file <kbd>{shortcut("⌘P")}</kbd>
                </button>
              }
            />
          </div>
        }
        detail={
          showing
            ? {
                key: "code-editor",
                content: <div className="dock-code-editor">{parts.editor}</div>,
                onBack: () => setBackAt(openSeq),
                actions: (
                  <button
                    type="button"
                    className="dock-code-board"
                    disabled={!showBoardTarget}
                    onClick={() => showBoardTarget && onShowOnBoard?.(showBoardTarget)}
                    title="Close the Dock and show this file on the board"
                  >
                    <SquareArrowOutUpRight size={12} strokeWidth={1.9} aria-hidden />
                    Show on board
                  </button>
                ),
              }
            : null
        }
        status={<DockStatus live={false}>{status}</DockStatus>}
      >
        {openTabs.length > 0 ? (
          <DockGroup title="Open" count={openTabs.length}>
            {openTabs.map((tab) => {
              const { title, path } = tabLabel(tab);
              const dirty = "dirty" in tab && tab.dirty;
              return (
                <DockRow
                  key={tab.id}
                  lead={<FileCode2 size={14} strokeWidth={1.8} aria-hidden />}
                  title={title}
                  meta={[path ? relative(rootDir, path) : "", dirty ? "unsaved" : ""].filter(Boolean).join(" · ") || undefined}
                  selected={tab.id === activeTabId}
                  onOpen={() => {
                    parts.selectTab(tab.id);
                    setBackAt(null);
                  }}
                />
              );
            })}
          </DockGroup>
        ) : null}
        <DockGroup title="Changed by this board" count={changedRows.length}>
          {changedRows.length === 0 ? (
            <p className="dock-code-none">{needle ? "No changed file matches." : "Nothing yet. Files an agent here edits will show up."}</p>
          ) : (
            changedRows.map((row) => (
              <DockRow
                key={row.path}
                lead={
                  <span className="dock-code-mark" data-status={row.status} aria-label={row.status === "A" ? "Added" : "Modified"}>
                    {row.status}
                  </span>
                }
                title={fileName(row.path)}
                meta={`${row.agent} · ${row.relativePath}`}
                selected={showing && row.path === showBoardTarget}
                onOpen={() => openAt(row.path)}
                hoverActions={
                  onOpenFileFromAgent ? (
                    <button
                      type="button"
                      className="dock-icon-btn"
                      aria-label={`Open ${fileName(row.path)} on board`}
                      title={`Place ${fileName(row.path)} on the board, wired to ${row.agent}`}
                      onClick={() => onOpenFileFromAgent(row.path, row.agentNodeId)}
                    >
                      <SquareArrowOutUpRight size={12} strokeWidth={1.9} aria-hidden />
                    </button>
                  ) : undefined
                }
              />
            ))
          )}
        </DockGroup>
        {recentRows.length > 0 ? (
          <DockGroup title="Recent" count={recentRows.length}>
            {recentRows.map((file) => (
              <DockRow
                key={file.path}
                lead={<FileCode2 size={14} strokeWidth={1.8} aria-hidden />}
                title={fileName(file.path)}
                meta={relative(rootDir, file.path)}
                onOpen={() => openAt(file.path)}
              />
            ))}
          </DockGroup>
        ) : null}
      </DockAppFrame>
    </div>
  );
}
