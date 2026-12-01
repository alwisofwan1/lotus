import type { SlashCommand } from "./slash-commands.js";

/**
 * Codex's own commands (read from its `/` list, v0.172), minus the ones that make no sense
 * from a phone: terminal setup, sign-out, deleting the session. Kept by hand, as for Claude.
 */
export const CODEX_BUILT_INS: readonly SlashCommand[] = [
  ["compact", "Shrink the conversation, keep a summary"],
  ["new", "Start a new chat"],
  ["resume", "Pick up a saved chat"],
  ["review", "Review the current changes"],
  ["diff", "Show the git diff"],
  ["status", "Session settings and token use"],
  ["model", "Switch the model and effort"],
  ["plan", "Switch to Plan mode"],
  ["goal", "Set or view the goal"],
  ["recap", "Summarize the conversation now"],
  ["fork", "Fork the current chat"],
  ["side", "Start a side conversation"],
  ["init", "Write an AGENTS.md for this repo"],
  ["presets", "Saved prompts and commands"],
  ["skills", "Use a skill"],
  ["mcp", "MCP tools"],
  ["permissions", "What Codex may do"],
  ["approve", "Allow one denied retry"],
  ["hooks", "Lifecycle hooks"],
  ["memories", "Memory settings"],
  ["ps", "Background terminals"],
  ["rename", "Rename this chat"],
  ["usage", "Account usage"],
  ["fast", "Faster replies, more usage"],
].map(([name, description]) => ({ name: name!, description: description!, source: "built-in" as const }));
