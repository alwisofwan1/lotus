/** Match CSI and OSC before the short escape because its character range includes their prefixes. */
const ANSI_RE =
  /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x1B\x07]*(?:\x1B\\|\x07)|[0-?@-Z\\-_])/g;

/** C0 controls a preview cannot draw; `\n` and `\b` are handled before this runs. */
const CONTROL_RE = /[\x00-\x07\x09\x0B-\x1F\x7F]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** The last [max] lines a person can read from a terminal's raw tail, for a stopped cell. */
export function lastTerminalLines(raw: string, max: number): string {
  let text = stripAnsi(raw).replace(/\r\n?/g, "\n");
  while (/[^\n\x08]\x08/.test(text)) text = text.replace(/[^\n\x08]\x08/g, "");
  const lines = text
    .replace(/\x08/g, "")
    .replace(CONTROL_RE, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("[Session ended"));
  return lines.slice(-max).join("\n");
}
