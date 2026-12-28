/**
 * When each project was last left. It answers two questions the store cannot: did an agent finish
 * after you looked away, and which project does Ctrl+Tab go back to. Kept across a restart of Lotus,
 * because the agents are too.
 */
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { lastUsedAt } from "./project-order";

export interface ProjectVisits {
  /** The project is on screen: whatever its agents did has been seen. */
  enter(projectId: string): void;
  leave(projectId: string, atMs: number): void;
  leftAt(projectId: string): number | undefined;
}

const STORAGE_KEY = "canvas-projects-left-at";

function stored(): Map<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return new Map(Object.entries(saved ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  } catch {
    return new Map();
  }
}

export function createProjectVisits(): ProjectVisits {
  const left = stored();
  const save = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(left))); } catch {}
  };
  return {
    enter: (projectId) => { left.delete(projectId); save(); },
    leave: (projectId, atMs) => { left.set(projectId, atMs); save(); },
    leftAt: (projectId) => left.get(projectId),
  };
}

export const projectVisits: ProjectVisits = createProjectVisits();

/** The project left last; before any switch, the one used last. */
export function previousProjectId(
  projects: readonly CodeCanvasProjectMeta[],
  activeProjectId: string | null,
  visits: Pick<ProjectVisits, "leftAt"> = projectVisits,
): string | null {
  const [previous] = projects
    .filter((project) => project.id !== activeProjectId)
    .sort((a, b) => (visits.leftAt(b.id) ?? 0) - (visits.leftAt(a.id) ?? 0) || lastUsedAt(b) - lastUsedAt(a));
  return previous?.id ?? null;
}
