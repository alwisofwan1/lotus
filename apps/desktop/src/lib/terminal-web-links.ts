import { WebLinksAddon } from "@xterm/addon-web-links";
import type { ILinkHandler } from "@xterm/xterm";
import { hideLinkTip, showLinkTip } from "./link-hover-tip";
import { linkClickHint, openLink, type LinkClick } from "./link-router";

/**
 * The default xterm WebLinksAddon opens links with `window.open()`, which is a no-op in the Tauri
 * WKWebView (popups return null) — so clicking a URL in a terminal silently does nothing. These
 * helpers hand a clicked link to the link router instead (`link-router.ts`): the terminal's own
 * Lotus browser by default, the system browser by setting or ⌘-click.
 */

/** Opens a link; `click` is the mouse event, which finds the nearest browser and carries ⌘. */
export type TerminalLinkOpener = (url: string, click?: LinkClick) => void | Promise<void>;

// Lazy: the module-level handler below is made at import, before any test mock has the export.
const routeLink: TerminalLinkOpener = (url, click) => openLink(url, { click });

// Mirror the Rust `open_external_link` allowlist so we never hand it a scheme it will reject.
const OPENABLE_SCHEME = /^(https?:\/\/|mailto:|tel:)/i;

/** Whether a terminal-detected URI is a safe external link we should open. */
export function isOpenableTerminalLink(uri: string): boolean {
  return OPENABLE_SCHEME.test(uri.trim());
}

/**
 * Open a clicked terminal link through the link router. Returns true when the link was openable
 * (and an open was attempted), false when it was ignored. The opener is injectable for testing.
 */
export function activateTerminalWebLink(
  uri: string,
  open: TerminalLinkOpener = routeLink,
  click?: LinkClick,
): boolean {
  const trimmed = uri.trim();
  if (!isOpenableTerminalLink(trimmed)) return false;
  void open(trimmed, click);
  return true;
}

function linkHost(event: MouseEvent): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest<HTMLElement>(".xterm") : null;
}

/**
 * xterm's `linkHandler` for OSC 8 hyperlinks (what Claude Code prints, given FORCE_HYPERLINK).
 * The URI lives in the escape, not the text, so a link Ink wrapped over two rows opens whole.
 * xterm's default asks via confirm() then window.open(): both dead in the WKWebView. Hover shows
 * the full target, since a link's label can differ from where it goes: in the link card for a web
 * address, as a plain tooltip for any other.
 */
export function createTerminalOscLinkHandler(open: TerminalLinkOpener = routeLink): ILinkHandler {
  return {
    activate: (event, uri) => {
      event.preventDefault();
      hideLinkTip();
      activateTerminalWebLink(uri, open, event);
    },
    hover: (event, uri) => {
      if (linkClickHint(uri)) {
        showLinkTip(uri, event);
        return;
      }
      const host = linkHost(event);
      if (host) host.title = uri;
    },
    leave: (event) => {
      hideLinkTip();
      linkHost(event)?.removeAttribute("title");
    },
  };
}

export const terminalOscLinkHandler = createTerminalOscLinkHandler();

/**
 * A WebLinksAddon wired to the link router — the drop-in replacement for the bare
 * `new WebLinksAddon()` whose default `window.open()` handler is dead in the WKWebView.
 */
export function createTerminalWebLinksAddon(): WebLinksAddon {
  return new WebLinksAddon((event, uri) => {
    event.preventDefault();
    hideLinkTip();
    activateTerminalWebLink(uri, routeLink, event);
  }, {
    hover: (event, uri) => showLinkTip(uri.trim(), event),
    leave: hideLinkTip,
  });
}
