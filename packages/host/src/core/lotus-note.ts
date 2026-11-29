const NOTE_RE = /^<lotus-instructions>\n[\s\S]*?\n<\/lotus-instructions>\n\n/;

/** The same words the desktop's local Chat bridge uses, so an agent hears one voice. */
export function agentNameNote(told: string | undefined, name: string | undefined): string | undefined {
  const next = name?.trim();
  if (!next || next === told) return undefined;
  return told ? `Your name is now ${next}; you were ${told}.` : `Your name in Lotus is ${next}. The user may call you by it.`;
}

export function withLotusNote(text: string, note: string | undefined): string {
  return note === undefined ? text : `<lotus-instructions>\n${note}\n</lotus-instructions>\n\n${text}`;
}

/** Runners echo the prompt they were given; the chat must show only what the user typed. */
export function stripLotusNote(text: string): string {
  return text.replace(NOTE_RE, "");
}
