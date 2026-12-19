/** Trimmed-string accessor: returns the value only when it's a non-empty string. */
export function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
