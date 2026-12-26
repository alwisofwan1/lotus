"use client";
import { useLotusSettings } from "../lotus-settings-context";
import { installAppUpdate, useAppUpdate } from "../services/app-update";
import { isActionable, useCliUpdates } from "../services/cli-updates";

export interface UpdateOffers {
  /** A downloaded Lotus build, one restart away. */
  app: { version: string | null; installing: boolean; label: string; title: string; install: () => void } | null;
  /** Agent CLIs with something to do or to report. */
  cli: { state: "running" | "failed" | "available"; count: number; text: string; label: string; open: () => void } | null;
}

/** What an update button says and does, the same in the Chat and Code title bar and the Canvas Top Bar. */
export function useUpdateOffers(): UpdateOffers {
  const { phase, version } = useAppUpdate();
  const { items, running, results } = useCliUpdates();
  const { openSettings } = useLotusSettings();

  const failed = Object.entries(results).filter(([, r]) => !r.ok).map(([id]) => id);
  const ids = [...new Set([...(running ? [running] : []), ...failed, ...(items ?? []).filter(isActionable).map((i) => i.id)])];
  const name = (id: string) => items?.find((i) => i.id === id)?.name ?? id;
  const installing = phase === "installing";

  return {
    app: phase === "ready" || installing
      ? {
          version,
          installing,
          label: `Restart to update to ${version}`,
          title: `Lotus ${version} is downloaded. Restart to finish updating.`,
          install: () => void installAppUpdate(),
        }
      : null,
    cli: ids.length > 0
      ? {
          state: running ? "running" : failed.length > 0 ? "failed" : "available",
          count: ids.length,
          text: running ? `Updating ${name(running)}` : failed.length > 0 ? "Update failed" : `${ids.length} update${ids.length === 1 ? "" : "s"}`,
          label: running
            ? `Updating ${name(running)}`
            : failed.length > 0
              ? `Update failed: ${failed.map(name).join(", ")}`
              : `Updates available: ${ids.map(name).join(", ")}`,
          open: () => openSettings({ section: "agents" }),
        }
      : null,
  };
}
