/**
 * The Space name that flashes in the middle of the screen when the camera flies to a Space
 * (decision 8). Module-level like canvasFrameNoticeStore: the fly path (useCanvasFrameUi.goToFrame)
 * announces, the one CanvasSpaceFlash draws, with no callback threaded through the page.
 */
export interface SpaceFlash {
  name: string;
  /** CSS colour of the Space (frameColorCss). */
  color: string;
  /** Bumps on every flash, so flying to the same Space twice replays it. */
  seq: number;
}

type Listener = (flash: SpaceFlash) => void;
const listeners = new Set<Listener>();
let seq = 0;

export const canvasSpaceFlashStore = {
  show(name: string, color: string): void {
    seq += 1;
    const flash = { name, color, seq };
    for (const listener of listeners) listener(flash);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
