import { useCallback, useEffect, useState } from "react";
import { tauriInvoke } from "@/lib/tauri/runtime";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { recipeSchema, runSchema, type Recipe, type RecipeAct, type RecipeRun, type RunAct } from "../domain/recipe/recipe";

/** The recipes with these ids, whatever became of them; without ids, all the user has. */
async function getRecipes(ids?: readonly string[]): Promise<Recipe[]> {
  const raw = await tauriInvoke<unknown[] | null>("lotusbot_recipes", { ids: ids ?? null });
  return (raw ?? []).flatMap((one) => {
    const parsed = recipeSchema.safeParse(one);
    return parsed.success ? [parsed.data] : [];
  });
}

async function getRun(id: string): Promise<RecipeRun | null> {
  return runSchema.safeParse(await tauriInvoke<unknown>("lotusbot_recipe_run", { id })).data ?? null;
}

interface Live<T> {
  /** null: not read yet, or not there. */
  value: T | null;
  busy: boolean;
  error: string | null;
  /** Shows what `change` gives back. True when it worked; the reason it did not is in `error`. */
  apply: (change: () => Promise<(now: T | null) => T | null>) => Promise<boolean>;
}

/** `load`'s answer as it is now: the agent, or a click elsewhere, can change it too. `load` must be stable. */
function useLive<T>(load: () => Promise<T | null>): Live<T> {
  const [value, setValue] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void load().then(
        (found) => live && setValue(found),
        (reason) => live && setError(String(reason)),
      );
    read();
    const stop = subscribeToAutomationChanges(read);
    return () => {
      live = false;
      stop();
    };
  }, [load]);
  const apply = useCallback(async (change: () => Promise<(now: T | null) => T | null>) => {
    setBusy(true);
    setError(null);
    try {
      setValue(await change());
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { value, busy, error, apply };
}

export interface LiveRecipes {
  /** null: not read yet. */
  recipes: Recipe[] | null;
  busy: boolean;
  error: string | null;
  act: (id: string, act: RecipeAct) => Promise<boolean>;
}

export function useRecipes(ids?: readonly string[]): LiveRecipes {
  // By value: a caller may build the array anew each time.
  const key = ids && JSON.stringify(ids);
  const load = useCallback(() => getRecipes(key === undefined ? undefined : (JSON.parse(key) as string[])), [key]);
  const { value, busy, error, apply } = useLive(load);
  const act = useCallback(
    (id: string, what: RecipeAct) =>
      apply(async () => {
        const changed = recipeSchema.parse(await tauriInvoke<unknown>("lotusbot_recipe_act", { id, act: what }));
        return (all) => all?.map((r) => (r.id === id ? changed : r)) ?? null;
      }),
    [apply],
  );
  return { recipes: value, busy, error, act };
}

export interface LiveRun {
  run: RecipeRun | null;
  busy: boolean;
  error: string | null;
  /** `first` runs before it, under the same busy state; when it fails, nothing changes. */
  act: (act: RunAct, first?: () => Promise<void>) => Promise<boolean>;
}

export function useRecipeRun(id: string): LiveRun {
  const load = useCallback(() => getRun(id), [id]);
  const { value, busy, error, apply } = useLive(load);
  const act = useCallback(
    (what: RunAct, first?: () => Promise<void>) =>
      apply(async () => {
        await first?.();
        const changed = runSchema.parse(await tauriInvoke<unknown>("lotusbot_recipe_run_act", { id, act: what }));
        return () => changed;
      }),
    [apply, id],
  );
  return { run: value, busy, error, act };
}
