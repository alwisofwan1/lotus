import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import type { ProjectActivity } from "./project-activity";

/** What closing a project does. One sentence for every place that asks. */
export const CLOSE_PROJECT_WARNING =
  "This stops its agents and deletes its canvas layout and notes. The folder stays on disk.";

const DAY_MS = 24 * 60 * 60_000;
const OLDER_AFTER_MS = 30 * DAY_MS;

/**
 * When a project was last used. Both stamps, because `lastOpenedAt` was not written on a project
 * switch before 2026-12-28, while the board's own save always moved `updatedAt`.
 */
export function lastUsedAt(project: CodeCanvasProjectMeta): number {
  return Math.max(project.lastOpenedAt, project.updatedAt);
}

/** The list as it stands after a switch, without reading the store again. */
export function stampProjectSwitch(
  projects: readonly CodeCanvasProjectMeta[],
  leavingId: string | null,
  enteringId: string,
  now: number,
): CodeCanvasProjectMeta[] {
  return projects.map((project) =>
    project.id === enteringId ? { ...project, lastOpenedAt: now }
      : project.id === leavingId ? { ...project, updatedAt: now }
        : project);
}

/** 0 needs you, 1 finished while you were away, 2 working, 3 quiet. */
export function activityRank(activity: ProjectActivity | undefined): number {
  if (activity?.needsYou.length) return 0;
  if (activity?.finished.length) return 1;
  return activity?.working.length ? 2 : 3;
}

export interface ProjectOrder {
  /** Projects whose agents ask, finished or work, most urgent first. */
  live: string[];
  /** The rest, last used first. */
  recent: string[];
  /** Quiet and unused for 30 days: folded behind one row. */
  older: string[];
}

export function orderProjects(
  projects: readonly CodeCanvasProjectMeta[],
  activities: ReadonlyMap<string, ProjectActivity>,
  now: number,
): ProjectOrder {
  const byUse = [...projects].sort((a, b) => lastUsedAt(b) - lastUsedAt(a));
  const rank = (project: CodeCanvasProjectMeta) => activityRank(activities.get(project.id));
  const quiet = byUse.filter((project) => rank(project) === 3);
  // A project with no stamp at all is unknown, not old.
  const isOld = (project: CodeCanvasProjectMeta) => lastUsedAt(project) > 0 && now - lastUsedAt(project) > OLDER_AFTER_MS;
  const recent = quiet.filter((project) => !isOld(project));
  return {
    live: byUse.filter((project) => rank(project) < 3).sort((a, b) => rank(a) - rank(b)).map((project) => project.id),
    recent: recent.map((project) => project.id),
    older: quiet.filter(isOld).map((project) => project.id),
  };
}

/** "now", "4m", "1h", "6d", "3mo", "2y"; empty when never stamped. */
export function shortAge(at: number, now: number): string {
  if (at <= 0) return "";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 30) return `${days}d`;
  return days < 365 ? `${Math.floor(days / 30)}mo` : `${Math.floor(days / 365)}y`;
}
