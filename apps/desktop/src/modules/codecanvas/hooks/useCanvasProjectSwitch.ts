"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { canvasKeptAgents, type CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { canvasProjectViewStateStore } from "../services/canvas-project-view-state";
import { rememberKeptAgents } from "../services/kept-agents";
import { previousProjectId, projectVisits } from "../services/project-visits";
import { useCanvasHotkeys } from "./useCanvasHotkeys";

interface Options {
  projects: readonly CodeCanvasProjectMeta[];
  activeProjectId: string | null;
  nodes: readonly { id: string }[];
  selectProject: (projectId: string) => Promise<unknown>;
  /** Bring one agent of the board on screen and hand it the keyboard. */
  focusAgent: (nodeId: string) => void;
}

/**
 * Switching projects from the project menu and with Ctrl+Tab. Returns `openProject(id, nodeId?)`:
 * with a node, the switch ends on that agent once its board is on screen.
 */
export function useCanvasProjectSwitch({ projects, activeProjectId, nodes, selectProject, focusAgent }: Options) {
  const latest = useRef({ activeProjectId, nodes, focusAgent });
  useEffect(() => { latest.current = { activeProjectId, nodes, focusAgent }; });
  const [landing, setLanding] = useState<{ projectId: string; nodeId: string } | null>(null);

  useEffect(() => {
    if (!activeProjectId) return;
    projectVisits.enter(activeProjectId);
    return () => projectVisits.leave(activeProjectId, Date.now());
  }, [activeProjectId]);

  // The agents that went on while Lotus was closed, so the menu knows them before their board is drawn.
  useEffect(() => {
    canvasKeptAgents().then(rememberKeptAgents).catch((error: unknown) => console.warn("[project-menu] running agents unknown", error));
  }, []);

  const openProject = useCallback((projectId: string, nodeId?: string) => {
    // A board that was left with another node maximised would cover the agent asked for.
    if (nodeId && projectId !== latest.current.activeProjectId) canvasProjectViewStateStore.rememberBoard(projectId);
    void selectProject(projectId).then(() => { if (nodeId) setLanding({ projectId, nodeId }); });
  }, [selectProject]);

  // Set after the switch settled, so this runs with the new board already drawn. A switch that was
  // overtaken by a later one finds another project active and does nothing.
  useEffect(() => {
    if (!landing) return;
    const now = latest.current;
    if (now.activeProjectId !== landing.projectId || !now.nodes.some((node) => node.id === landing.nodeId)) return;
    now.focusAgent(landing.nodeId);
  }, [landing]);

  useCanvasHotkeys({
    "previous-project": () => {
      const previous = previousProjectId(projects, activeProjectId);
      if (previous) openProject(previous);
    },
  });

  return openProject;
}
