import type { NativePage } from "../native/use-native-page";
import { hostOf } from "../domain/preview";

interface PageNoticeProps {
  url: string | null;
  native: NativePage;
  /** The address the chat mentioned, offered while nothing is open. */
  detected: { url: string; command: string | null } | null;
  onNavigate: (url: string) => void;
}

/** What the page's box says while the native page is not over it. */
export function PageNotice({ url, native, detected, onNavigate }: PageNoticeProps) {
  const { page, waiting, error, still, device, again } = native;
  if (!url) {
    return (
      <div className="chat-stage-empty">
        <p className="chat-stage-empty-title">Nothing open yet</p>
        {detected && (
          <button type="button" className="chat-stage-found" onClick={() => onNavigate(detected.url)}>
            <span className="chat-stage-found-url">{hostOf(detected.url)}</span>
            {detected.command && <code className="chat-stage-found-cmd">{detected.command}</code>}
            <span className="chat-stage-open">Open</span>
          </button>
        )}
        <p className="chat-stage-empty-hint">{detected ? "or type an address above" : "Type an address above, like localhost:3000"}</p>
      </div>
    );
  }
  if (waiting) {
    return (
      <div className="chat-stage-empty" role="status">
        <p className="chat-stage-empty-title">Waiting for {hostOf(url)}</p>
        <p className="chat-stage-empty-hint">Nothing answers there yet. The page opens as soon as the server starts.</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="chat-stage-empty">
        <p className="chat-stage-error">{error}</p>
        <button type="button" className="chat-stage-retry" onClick={again}>
          Retry
        </button>
      </div>
    );
  }
  // Seen only while something hides the page. One that asks is shown as it was when it asked.
  const frame = page.dialog ? page.dialog.still : still;
  if (!frame) return page.dialog ? null : <p className="chat-stage-paused">{hostOf(url)}</p>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise
    <img className="chat-stage-frame" src={frame} alt="" style={device ? { position: "absolute", left: device.x, top: device.y, width: device.width, height: device.height } : undefined} />
  );
}
