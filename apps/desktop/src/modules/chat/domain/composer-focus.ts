// ⌘L (Ctrl+L off macOS) puts the caret back in the chat composer from anywhere on the chat page.
// The same chord already means "add this selection to the chat" (SelectionToChat): both say
// "take me to the chat", and with a selection the quote goes in and the caret follows it.

import { chordLetter, hasPrimaryModifier, type PlatformChordEventLike } from "@/lib/hotkeys/platform-chords";

export function isFocusComposerShortcut(event: PlatformChordEventLike, platform?: string): boolean {
  return chordLetter(event) === "l" && !event.shiftKey && !event.altKey && hasPrimaryModifier(event, platform);
}
