/** A tool call as the timeline keeps it. */
export interface ToolCall {
  name: string;
  output: string | null;
}

/**
 * Each different `"key":"value"` in the answers of the tools whose name matches, in order. Read as text and
 * not parsed: an answer can come wrapped (outside text) or cut (a long list), and each provider puts its own
 * prefix before the tool's name.
 */
export function idsIn(calls: readonly ToolCall[], tool: RegExp, key = "id"): string[] {
  const pattern = new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`, "g");
  return [...new Set(calls.filter((c) => tool.test(c.name)).flatMap((c) => [...(c.output ?? "").matchAll(pattern)].map((m) => JSON.parse(m[1]) as string)))];
}
