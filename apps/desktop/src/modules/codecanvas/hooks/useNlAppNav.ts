"use client";
import { useCallback, useMemo } from "react";
import type { CanvasAppNav } from "../components/CanvasControlCluster";
import type { AppCommand, CanvasProjectRef } from "../services/canvas-nl-command";
import { projectDisplayName, buildRecentProjects } from "../services/recent-projects";

export interface NlAppNav {
  /** The app-effect channel as the host passed it. */
  nav: CanvasAppNav | undefined;
  /** Open projects as NL-matchable refs, or undefined when the channel is not wired. */
  projectRefs: CanvasProjectRef[] | undefined;
  activeProjectId: string | undefined;
  /** The project "go back" resolves to. */
  previousProjectId: string | undefined;
  /** Display name of the active project, or null. */
  activeProjectName: string | null;
  /** Routes an app-level effect to the host's navigation callbacks. */
  runApp: (command: AppCommand) => boolean;
}

/**
 * The command bar's view of the app-effect channel: switch_project/open_page/new_project/close_project
 * resolve against it. The bar draws no navigation of its own — the Top Bar owns those controls.
 */
export function useNlAppNav(appNav: CanvasAppNav | undefined): NlAppNav {
  // The app-effect channel: switch_project/open_page/new_project/close_project resolve against it.
  const nav = appNav;
  const navProjects = nav?.projects;
  const navActiveProjectId = nav?.activeProjectId;
  // Open projects as NL-matchable refs (name = alias || folder basename), so "switch to project Beta"
  // and "close project X" resolve against the real project list. Only meaningful when the app-effect
  // channel is wired (the host provides projects + navigation callbacks); undefined otherwise so those
  // intents error cleanly.
  const projectRefs = useMemo<CanvasProjectRef[] | undefined>(
    () => navProjects?.map((p) => ({ id: p.id, name: projectDisplayName(p) })),
    [navProjects],
  );
  // The project "go back" resolves to — the most-recently-opened project other than the active one.
  const previousProjectId = useMemo<string | undefined>(
    () => (navProjects ? buildRecentProjects(navProjects, { excludeId: navActiveProjectId })[0]?.id : undefined),
    [navProjects, navActiveProjectId],
  );
  // Routes an app-level effect (switch project / open a page / new / close project) to the host's
  // navigation callbacks. No-op when the channel isn't wired — app intents can't resolve without projects.
  const runApp = useCallback(
    (command: AppCommand): boolean => {
      if (!nav) return false; // no app-effect channel → the effect is a no-op, report it as such
      switch (command.type) {
        case "switch-project":
          nav.onSelectProject(command.projectId);
          return true;
        case "open-page":
          if (command.page === "settings") nav.onOpenSettings();
          else nav.onOpenCanvases();
          return true;
        case "new-project":
          nav.onNewProject();
          return true;
        case "close-project":
          nav.onCloseProject(command.projectId);
          return true;
      }
    },
    [nav],
  );
  const activeProjectMeta = navProjects?.find((project) => project.id === navActiveProjectId) ?? null;
  const activeProjectName = activeProjectMeta ? projectDisplayName(activeProjectMeta) : null;
  const activeProjectId = navActiveProjectId ?? undefined;
  return useMemo(
    () => ({ nav, projectRefs, activeProjectId, previousProjectId, activeProjectName, runApp }),
    [nav, projectRefs, activeProjectId, previousProjectId, activeProjectName, runApp],
  );
}
