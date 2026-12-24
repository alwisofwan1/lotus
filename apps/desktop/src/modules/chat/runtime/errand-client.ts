import { useCallback, useEffect, useState } from "react";
import { tauriInvoke } from "@/lib/tauri/runtime";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { errandSchema, type Errand, type ErrandAct } from "../domain/errand/errand";

/** The errands with these ids, whatever became of them; without ids, all that are still open. */
export async function getErrands(ids?: readonly string[]): Promise<Errand[]> {
  const raw = await tauriInvoke<unknown[] | null>("lotusbot_errands", { ids: ids ?? null });
  return (raw ?? []).flatMap((one) => {
    const parsed = errandSchema.safeParse(one);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function actOnErrand(id: string, act: ErrandAct): Promise<Errand> {
  return errandSchema.parse(await tauriInvoke<unknown>("lotusbot_errand_act", { id, act }));
}

export interface LiveErrands {
  /** null: not read yet. */
  errands: Errand[] | null;
  busy: boolean;
  error: string | null;
  /** True when it worked; the reason it did not is in `error`. */
  act: (id: string, act: ErrandAct) => Promise<boolean>;
}

/** Errands as they are now: a click elsewhere, LotusBot, or the clock can change them too. */
export function useErrands(ids?: readonly string[]): LiveErrands {
  const [errands, setErrands] = useState<Errand[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // By value: a caller may build the array anew each time.
  const key = ids && JSON.stringify(ids);

  useEffect(() => {
    let live = true;
    const load = () =>
      void getErrands(key === undefined ? undefined : (JSON.parse(key) as string[])).then(
        (found) => live && setErrands(found),
        (reason) => live && setError(String(reason)),
      );
    load();
    const stop = subscribeToAutomationChanges(load);
    return () => {
      live = false;
      stop();
    };
  }, [key]);

  const act = useCallback(async (id: string, what: ErrandAct) => {
    setBusy(true);
    setError(null);
    try {
      const changed = await actOnErrand(id, what);
      setErrands((all) => all?.map((e) => (e.id === id ? changed : e)) ?? null);
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { errands, busy, error, act };
}
