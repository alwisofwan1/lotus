// What a page in the Lotus Browser logged, as the human sees it (#375): the collector's entries
// (scripts/browser/canvas-collector.js), sorted into the problems worth a chip in the bar.

/** One entry of the page's collector: last 200, secrets already hidden. */
export type PageEntry =
  | { seq: number; ts: number; kind: "console"; level: "log" | "info" | "warn" | "error" | "debug"; text: string }
  | { seq: number; ts: number; kind: "error"; message: string; stack?: string; source?: string }
  | { seq: number; ts: number; kind: "network"; method: string; url: string; status: number; ok?: boolean; durationMs: number; errorText?: string };

/** Something that broke on the page; the same thing again is one problem with a count. */
export interface Problem {
  key: string;
  kind: "error" | "console" | "request";
  /** The message, or "GET /api/orders". */
  title: string;
  /** "orders-table.tsx:42", a status ("500"), or why a request got no answer; null if unknown. */
  place: string | null;
  count: number;
  lastTs: number;
  /** The newest entry behind it. */
  entry: PageEntry;
}

/** The request's address as read on this page: its path on the page's own host, else in full. */
export function requestPath(url: string, page: string | null): string {
  try {
    const at = new URL(url, page ?? undefined);
    const home = page ? new URL(page) : null;
    return home && at.host === home.host ? `${at.pathname}${at.search}` : at.href;
  } catch {
    return url;
  }
}

/** "orders-table.tsx:42" from a stack's first frame that names a file. */
function placeOf(stack: string | undefined): string | null {
  const frame = stack?.split("\n").find((line) => /:\d+:\d+\)?\s*$/.test(line));
  const at = frame && /([^/\s(]+):(\d+):\d+\)?\s*$/.exec(frame);
  return at ? `${at[1]}:${at[2]}` : null;
}

export function isProblem(entry: PageEntry): boolean {
  if (entry.kind === "error") return true;
  if (entry.kind === "console") return entry.level === "error";
  return entry.ok === false || entry.status === 0 || entry.status >= 400;
}

function problemOf(entry: PageEntry, page: string | null): Omit<Problem, "count" | "lastTs" | "entry"> {
  if (entry.kind === "error") {
    const place = placeOf(entry.stack);
    return { key: `error ${entry.message} ${place}`, kind: "error", title: entry.message, place };
  }
  if (entry.kind === "console") return { key: `console ${entry.text}`, kind: "console", title: entry.text, place: null };
  const title = `${entry.method} ${requestPath(entry.url, page)}`;
  const place = entry.status > 0 ? String(entry.status) : (entry.errorText ?? "No answer");
  return { key: `request ${title} ${place}`, kind: "request", title, place };
}

/** The page's problems, newest first. */
export function problemsOf(entries: readonly PageEntry[], page: string | null): Problem[] {
  const byKey = new Map<string, Problem>();
  for (const entry of entries) {
    if (!isProblem(entry)) continue;
    const found = problemOf(entry, page);
    const was = byKey.get(found.key);
    byKey.set(found.key, was ? { ...was, count: was.count + 1, lastTs: Math.max(was.lastTs, entry.ts), entry: entry.ts >= was.lastTs ? entry : was.entry } : { ...found, count: 1, lastTs: entry.ts, entry });
  }
  return [...byKey.values()].sort((a, b) => b.lastTs - a.lastTs);
}

/** The bar's chip: red with the problems once there is one, quiet amber for warnings alone, else none. */
export function barChip(entries: readonly PageEntry[], page: string | null): { tone: "error" | "warn"; count: number; label: string } | null {
  const problems = problemsOf(entries, page).length;
  if (problems > 0) return { tone: "error", count: problems, label: `${problems} problem${problems === 1 ? "" : "s"}` };
  const warnings = new Set(entries.flatMap((e) => (e.kind === "console" && e.level === "warn" ? [e.text] : []))).size;
  return warnings > 0 ? { tone: "warn", count: warnings, label: `${warnings} warning${warnings === 1 ? "" : "s"}` } : null;
}

/** Failed requests this close to a problem are sent with it: often they are its cause. */
const NEAR_MS = 5000;
const STACK_LINES = 10;

/** "localhost:3000/orders". */
function pagePlace(page: string): string {
  try {
    const url = new URL(page);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return page;
  }
}

type Request = Extract<PageEntry, { kind: "network" }>;

/** "GET /api/orders → 500", without the time: the same request again reads the same. */
function requestWhat(entry: Request, page: string | null): string {
  const answer = entry.status > 0 ? String(entry.status) : `no answer${entry.errorText ? `: ${entry.errorText}` : ""}`;
  return `${entry.method} ${requestPath(entry.url, page)} → ${answer}`;
}

function requestLine(entry: Request, page: string | null): string {
  return `${requestWhat(entry, page)} (${entry.durationMs} ms)`;
}

/** What the agent reads when the human hands it a problem: plain lines, nothing it must parse. */
export function problemNote(problem: Problem, page: string, entries: readonly PageEntry[]): string {
  const times = problem.count > 1 ? ` (${problem.count} times)` : "";
  const lines = [`A problem on the page ${pagePlace(page)}:`];
  const entry = problem.entry;
  if (entry.kind === "network") {
    lines.push(`Request: ${requestLine(entry, page)}${times}`);
    return lines.join("\n");
  }
  lines.push(`${entry.kind === "error" ? "Error" : "Console error"}: ${problem.title}${times}`);
  if (problem.place) lines.push(`Where: ${problem.place}`);
  const stack = entry.kind === "error" ? entry.stack?.split("\n").filter((line) => /^\s+at\s|@/.test(line)).slice(0, STACK_LINES) : undefined;
  if (stack?.length) lines.push("Stack:", ...stack);
  // The same request failing again is one item with a count; a single one keeps its time.
  const near = new Map<string, Request[]>();
  for (const e of entries) {
    if (e.kind !== "network" || !isProblem(e) || Math.abs(e.ts - problem.lastTs) > NEAR_MS) continue;
    const what = requestWhat(e, page);
    near.set(what, [...(near.get(what) ?? []), e]);
  }
  const items = [...near].slice(0, 3).map(([what, all]) => (all.length > 1 ? `${what} (${all.length} times)` : requestLine(all[0], page)));
  if (items.length) lines.push(`Requests that failed near it: ${items.join("; ")}`);
  return lines.join("\n");
}

/**
 * A page the human builds, where its problems are worth a chip: localhost, a loopback or private
 * address, a `.localhost` / `.local` / `.test` name, or a file. A public site's errors are not the
 * human's to fix, and a red "2 problems" on YouTube only confused (2026-12-04).
 */
export function isDevAddress(url: string | null | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "file:") return true;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "0.0.0.0" || host === "::1") return true;
  if (/\.(localhost|local|test)$/.test(host)) return true;
  const ip = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
