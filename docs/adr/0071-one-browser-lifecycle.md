# 0071 — Every Lotus Browser webview lives through one lifecycle module

- **Status:** Accepted (2026-12-14)
- **Deciders:** maintainer
- **Related:** ADR-0012 (Canvas Browser Node), Lotus Task #374 (popups, dialogs, downloads)

Lotus makes page webviews in three places: the **Preview** / Code pane Browser
(`browser_preview.rs`), the **Canvas Browser Node** (`canvas_browser.rs`) and the standalone
Lotus Browser window a link opens when no browser is near. Each place built its own webview and had
to remember the same rules itself. They drifted:

- the standalone window had none of the guards, so a page there got the microphone and camera with
  no prompt (wry grants them to any page);
- a Preview's close left the agent reads waiting on it to run out their budget, and kept an agent's
  grant for the next page at the same slot; a Canvas close never told the agent side;
- a Canvas park was signalled by a 1×1 size, which the frontend's UI-zoom scaling turned into
  1.25 px at 125%, so the node was shrunk instead of hidden.

**Decision.** Each owner still builds its own webview (their navigation handlers really differ), then
hands it to `browser_preview::lifecycle`:

- `guard(webview, kind)` — after creation, always. Media capture is always denied. Preview also gets
  the download, popup and dialog watchers; the window gets downloads and popups; a Canvas page gets
  neither bar-bound watcher. `dialog_script(kind)` picks the page's `alert`/`confirm` answer: only
  Preview has a bar to ask, the others answer at once.
- `park(webview)` — hide off-window at its real size, media paused.
- `close(app, closing, webview)` — forget the registry entry and read grant, the served folder,
  pending agent reads and the agent's grant, then close the page (`close_webview`, which ends the
  WebContent process). Owners clear their own stores besides.

A park is an explicit `parked: true` on the bounds, never a size.

A test (`every_page_webview_is_guarded`) counts the webviews each owner makes against its `guard`
calls, so a new place that makes a page webview cannot skip the guards silently.

**Amended 2026-12-23: a parked page an agent uses is awake.** A chat's agent keeps working while the
human reads another chat, so its page must load and run with no bar on screen
(`browser_agent_nav/background.rs`). A page hidden with `setHidden` gets no animation frames and about
one timer tick every second or two; one that is only off-window runs at full speed (measured in a
standalone WKWebView probe on macOS 27). So `wake(webview)` shows a parked page off-window, and it
sleeps again two minutes after the last agent use. The binding of a chat's agent outlives its bar
while the page lives. With no bar there is nobody to ask: a step that needs a yes is refused at once,
never allowed.

**Amended 2026-12-25: Rust keeps the record of Chat and Code pages** (`browser_pages.rs`): whose a
page is (chat or Code pane, the human's or the agent's), its last address, and the budget of five
open ones. Whoever makes a page says whose it is; no code reads that out of the slot's name. The UI
only says which pages are on screen (`browser_preview_hold`). When the UI of a window loads again,
its pages park, and it takes them back with `browser_preview_pages` instead of opening new ones.

**Not decided here:** a sweep when a whole window is destroyed, and one policy/approval/screenshot
store for all browser kinds. Both need a probe first.
