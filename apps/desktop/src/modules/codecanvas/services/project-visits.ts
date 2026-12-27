/**
 * When each project was last left, in this session. It answers two questions the store cannot: did
 * an agent finish after you looked away, and which project does Ctrl+Tab go back to.
 */
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { lastUsedAt } from "./project-order";

export interface ProjectVisits {
  /** The project is on screen: whatever its agents did has been seen. */
  enter(projectId: string): void;
  leave(projectId: string, atMs: number): void;
  leftAt(projectId: string): number | undefined;
}

export function createProjectVisits(): ProjectVisits {
  const left = new Map<string, number>();
  return {
    enter: (projectId) => { left.delete(projectId); },
    leave: (projectId, atMs) => { left.set(projectId, atMs); },
    leftAt: (projectId) => left.get(projectId),
  };
}

export const projectVisits: ProjectVisits = createProjectVisits();

/** The project left last; before any switch in this session, the one used last. */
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
