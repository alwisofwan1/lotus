import { isTauri, tauriInvoke } from "@/lib/tauri/runtime";

/** One thing an agent did in a browser (`browser_agent/steps.rs`). */
export interface AgentStep {
  id: string;
  /** When it began, and how long it took, in ms. */
  at: number;
  ms: number;
  agent: string;
  /** "Clicked", "Could not click". */
  verb: string;
  object: string;
  /** Where it acted, in parts of the picture (0 to 1). */
  target: { x: number; y: number; width: number; height: number } | null;
  failed: string | null;
  /** It typed a secret: neither the words nor the picture hold it. */
  secret: boolean;
  picture: boolean;
  /** How the page looked after the last step. */
  result: boolean;
}

const STEPS_EVENT = "browser-preview-agent-steps";

export async function readAgentSteps(slot: string): Promise<AgentStep[]> {
  if (!isTauri()) return [];
  const bytes = await tauriInvoke<ArrayBuffer>("browser_preview_agent_steps", { slot, picture: null });
  return bytes.byteLength === 0 ? [] : (JSON.parse(new TextDecoder().decode(bytes)) as AgentStep[]);
}

/** Null when it is gone: only the newest steps are kept. */
export async function readAgentStepPicture(slot: string, id: string): Promise<Blob | null> {
  if (!isTauri()) return null;
  const bytes = await tauriInvoke<ArrayBuffer>("browser_preview_agent_steps", { slot, picture: id });
  return bytes.byteLength === 0 ? null : new Blob([bytes]);
}

export async function listenAgentSteps(onSteps: (label: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ label: string }>(STEPS_EVENT, (event) => onSteps(event.payload.label));
}
