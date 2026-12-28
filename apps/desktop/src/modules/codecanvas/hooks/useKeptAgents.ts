"use client";
import { useEffect } from "react";
import { canvasKeptAgents, canvasRemoteAgents } from "@/lib/tauri/codecanvas";
import { rememberKeptAgents } from "../services/kept-agents";

/** An agent on another machine reaches this desktop only while its project is on screen. */
export const REMOTE_POLL_MS = 10_000;

/** Lets the project menu know the agents of boards that are not drawn. */
export function useKeptAgents(hasRemoteProject: boolean): void {
  useEffect(() => {
    canvasKeptAgents()
      .then((agents) => rememberKeptAgents(agents))
      .catch((error: unknown) => console.warn("[project-menu] running agents unknown", error));
  }, []);

  useEffect(() => {
    if (!hasRemoteProject) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (connect: boolean) => {
      canvasRemoteAgents(connect)
        .then((machines) => {
          if (live) for (const { machine, agents } of machines) rememberKeptAgents(agents, machine);
        })
        .catch((error: unknown) => console.warn("[project-menu] agents on other machines unknown", error))
        .finally(() => { if (live) timer = setTimeout(ask, REMOTE_POLL_MS, false); });
    };
    ask(true);
    return () => { live = false; clearTimeout(timer); };
  }, [hasRemoteProject]);
}
