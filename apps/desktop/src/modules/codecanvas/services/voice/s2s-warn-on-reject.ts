/** A fire-and-forget voice call whose failure changes nothing on screen: say it in the console. */
export function warnOnReject(call: Promise<unknown> | undefined, action: string): void {
  Promise.resolve(call).catch((err: unknown) => {
    console.warn(`[s2s] ${action} failed:`, err instanceof Error ? err.message : String(err));
  });
}
