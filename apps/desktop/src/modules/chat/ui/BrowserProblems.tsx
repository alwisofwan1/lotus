"use client";

import { CircleAlert, Dot, Sparkles, SquareTerminal, Trash2, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { inspectEmbeddedBrowserPreview, listenBrowserPreviewLoad, readBrowserPageLogs, browserPreviewSlotSuffix } from "@/lib/tauri/browser-preview";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";
import { barChip, problemNote, problemsOf, requestPath, type PageEntry, type Problem } from "../domain/page-problems";

// The human's view of what the page logged (#375): a chip in the bar once something broke, and a
// small panel under the page. The full picture stays in the Web Inspector (⌥⌘I).

/** ⌥⌘J / ⌥⌘I on a Mac; Ctrl+Shift+J / I elsewhere, as the inspector (Ctrl+Alt is AltGr there). */
function useDevKeys(): { panel: string; inspector: string } {
  const keyLabel = useFormatShortcut();
  const mac = keyLabel("⌘") === "⌘";
  return { panel: mac ? "⌥⌘J" : keyLabel("⇧⌘J"), inspector: mac ? "⌥⌘I" : keyLabel("⇧⌘I") };
}

/** How often a shown page's collector is read. */
export const PROBLEMS_POLL_MS = 2000;
/** The collector keeps its last 200; so does the panel. */
const KEEP = 200;

/** The page's collector, read while the page is shown; empty again when the next page starts. */
export function usePageLogs(slot: string, ready: boolean) {
  const [entries, setEntries] = useState<PageEntry[]>([]);
  const [page, setPage] = useState<string | null>(null);
  const since = useRef(-1);
  // A page load reads too, but only while the page is one worth reading (a dev address).
  const readyRef = useRef(ready);
  useEffect(() => {
    readyRef.current = ready;
  });
  const read = useCallback(async () => {
    const got = await readBrowserPageLogs(slot, since.current).catch(() => null);
    if (!got) return;
    // A new document numbers from 1 again: what was kept belongs to the last page.
    const fresh = got.maxSeq < since.current;
    // Two reads can overlap (the poll and a page load); the later one must not add the same entries again.
    const added = fresh ? got.entries : got.entries.filter((e) => e.seq > since.current);
    since.current = Math.max(fresh ? -1 : since.current, got.maxSeq);
    setPage(got.url || null);
    if (fresh) setEntries(added.slice(-KEEP));
    else if (added.length > 0) setEntries((was) => [...was, ...added].slice(-KEEP));
  }, [slot]);

  useEffect(() => {
    const suffix = browserPreviewSlotSuffix(slot);
    let live = true;
    let off: (() => void) | undefined;
    void listenBrowserPreviewLoad(({ label, phase }) => {
      if (!label.endsWith(suffix)) return;
      if (phase === "started") {
        since.current = -1;
        setEntries([]);
      } else if (readyRef.current) void read();
    }).then((un) => (live ? (off = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(off);
    };
  }, [slot, read]);

  useEffect(() => {
    if (!ready) return;
    const first = setTimeout(() => void read(), 0);
    const timer = setInterval(() => void read(), PROBLEMS_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [ready, read]);

  const clear = () => setEntries([]);
  return { entries, page, clear };
}

/** The bar's chip: only there once the page has a problem (or, quietly, a warning). */
export function ProblemsChip({ entries, page, open, onToggle }: { entries: readonly PageEntry[]; page: string | null; open: boolean; onToggle: () => void }) {
  const keys = useDevKeys();
  const chip = barChip(entries, page);
  if (!chip) return null;
  const Icon = chip.tone === "error" ? CircleAlert : TriangleAlert;
  return (
    <button type="button" className="chat-stage-problems" data-tone={chip.tone} aria-expanded={open} title={`${chip.label} · ${keys.panel}`} onClick={onToggle}>
      <Icon size={12} aria-hidden />
      {chip.label}
    </button>
  );
}

type Tab = "problems" | "console" | "network";

/** Under the page, never over it: the page is a native view. */
export function ProblemsPanel({ slot, entries, page, onAsk, onClear, onClose }: { slot: string; entries: readonly PageEntry[]; page: string | null; onAsk?: (text: string) => void; onClear: () => void; onClose: () => void }) {
  const keys = useDevKeys();
  const [tab, setTab] = useState<Tab>("problems");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const problems = problemsOf(entries, page);
  const logs = entries.filter((e) => e.kind !== "network");
  const requests = entries.filter((e): e is Extract<PageEntry, { kind: "network" }> => e.kind === "network");
  const tabs: [Tab, string, number, boolean][] = [
    ["problems", "Problems", problems.length, problems.length > 0],
    ["console", "Console", logs.length, false],
    ["network", "Network", requests.length, false],
  ];
  const ask = (problem: Problem) => onAsk?.(problemNote(problem, page ?? "", entries));
  return (
    <section className="chat-problems" aria-label="Page problems">
      <div className="chat-problems-head">
        <div className="chat-problems-tabs" role="tablist" aria-label="Show">
          {tabs.map(([id, label, n, bad]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className="chat-problems-tab" onClick={() => setTab(id)}>
              {label}
              <span className="chat-problems-n" data-bad={bad || undefined}>{n}</span>
            </button>
          ))}
        </div>
        <span className="chat-problems-grow" />
        <button type="button" className="chat-problems-tool" aria-label="Clear" title="Clear" onClick={onClear}>
          <Trash2 size={13} aria-hidden />
        </button>
        <button type="button" className="chat-problems-tool" onClick={() => void inspectEmbeddedBrowserPreview(slot)}>
          <SquareTerminal size={13} aria-hidden />
          Web Inspector <kbd aria-hidden>{keys.inspector}</kbd>
        </button>
        <button type="button" className="chat-problems-tool" aria-label="Close" title={`Close · ${keys.panel}`} onClick={onClose}>
          <X size={13} aria-hidden />
        </button>
      </div>
      <ul className="chat-problems-rows">
        {tab === "problems" &&
          (problems.length === 0 ? (
            <li className="chat-problems-empty">No problems on this page.</li>
          ) : (
            problems.map((p) => {
              const open = openKey === p.key;
              const stack = open && p.entry.kind === "error" ? p.entry.stack : undefined;
              return (
                <li key={p.key} className="chat-problems-row" data-open={open || undefined}>
                  <CircleAlert size={13} className="chat-problems-lv" data-tone="error" aria-hidden />
                  <button type="button" className="chat-problems-txt" aria-expanded={open} onClick={() => setOpenKey(open ? null : p.key)}>
                    <span className="chat-problems-main">{p.title}</span>
                    <span className="chat-problems-sub">
                      {[p.place, p.count > 1 ? `${p.count}×` : null].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  {stack && <pre className="chat-problems-stack">{stack}</pre>}
                  {onAsk && (
                    <button type="button" className="chat-problems-ask" onClick={() => ask(p)}>
                      <Sparkles size={12} aria-hidden />
                      Ask agent
                    </button>
                  )}
                </li>
              );
            })
          ))}
        {tab === "console" &&
          (logs.length === 0 ? (
            <li className="chat-problems-empty">Nothing logged yet.</li>
          ) : (
            [...logs].reverse().map((e) => (
              <li key={e.seq} className="chat-problems-row">
                {e.kind === "error" || (e.kind === "console" && e.level === "error") ? (
                  <CircleAlert size={13} className="chat-problems-lv" data-tone="error" aria-hidden />
                ) : e.kind === "console" && e.level === "warn" ? (
                  <TriangleAlert size={13} className="chat-problems-lv" data-tone="warn" aria-hidden />
                ) : (
                  <Dot size={13} className="chat-problems-lv" aria-hidden />
                )}
                <span className="chat-problems-txt">
                  <span className="chat-problems-main">{e.kind === "console" ? e.text : e.kind === "error" ? e.message : ""}</span>
                </span>
              </li>
            ))
          ))}
        {tab === "network" &&
          (requests.length === 0 ? (
            <li className="chat-problems-empty">No requests yet.</li>
          ) : (
            [...requests].reverse().map((e) => {
              const bad = e.ok === false || e.status === 0 || e.status >= 400;
              return (
                <li key={e.seq} className="chat-problems-row">
                  <Dot size={13} className="chat-problems-lv" data-tone={bad ? "error" : undefined} aria-hidden />
                  <span className="chat-problems-txt">
                    <span className="chat-problems-main">{`${e.method} ${requestPath(e.url, page)}`}</span>
                    {e.errorText && <span className="chat-problems-sub">{e.errorText}</span>}
                  </span>
                  <span className="chat-problems-side">
                    <span className="chat-problems-status" data-bad={bad || undefined}>{e.status > 0 ? e.status : "—"}</span>
                    {e.durationMs} ms
                  </span>
                </li>
              );
            })
          ))}
      </ul>
      <p className="chat-problems-limits">Page requests (fetch, XHR) and console · last 200 · tokens and passwords hidden · cleared on reload</p>
    </section>
  );
}
