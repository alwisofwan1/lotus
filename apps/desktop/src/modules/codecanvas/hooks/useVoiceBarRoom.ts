import { useEffect, useState } from "react";

/** The command bar steps away from a Board's picture, but not while the microphone is open or it asks something (canvas-board-agent.css). */
const STAYS = "[data-voice], .canvas-nl-live-voice, .canvas-nl-confirm";

/** How much of the canvas's foot the command bar takes now, in pixels; 0 while it is away. */
export function useVoiceBarRoom(): number {
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>(".canvas-nl-bar");
    const host = bar?.offsetParent;
    if (!bar || !host) return;
    // Laid out, not painted: the bar slides in, and where it slides from is not where it stays.
    const read = () => setRoom(bar.querySelector(STAYS) ? Math.max(0, host.clientHeight - bar.offsetTop) : 0);
    read();
    const changes = new MutationObserver(read);
    changes.observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-voice"] });
    const size = new ResizeObserver(read);
    size.observe(bar);
    size.observe(host);
    return () => { changes.disconnect(); size.disconnect(); };
  }, []);
  return room;
}
