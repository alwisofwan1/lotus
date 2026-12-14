/** How long the ApiClient waits for a backend; one hung call must not freeze every phone's output. */
const DEFAULT_MS = 15_000;

/** Starting an agent may wait on a cold CLI and the desktop's window; a clone starts a git job. */
const LONG_MS = 60_000;

/** Dictation uploads up to 8 MB, then the backend gives the provider 60 s (`voice_http.rs`). */
const DICTATION_MS = 90_000;

const LONG: Record<string, number> = {
  "POST /api/fleet/spawn": LONG_MS,
  "POST /api/fleet/dispatch": LONG_MS,
  "POST /api/projects/clone": LONG_MS,
  "POST /api/stt/transcribe": DICTATION_MS,
};

export type TimeoutFor = (method: string, path: string) => number;

export const requestTimeoutMs: TimeoutFor = (method, path) =>
  LONG[`${method} ${path.split("?")[0]}`] ?? DEFAULT_MS;
