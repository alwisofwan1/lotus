# What WKWebView + wry 0.54 allow: find, zoom, Inspector, popups, permissions

Scope: the macOS child webviews that `apps/desktop/src-tauri/src/browser_preview.rs` (and
`canvas_browser.rs`) create through Tauri 2.10.3 / tauri-runtime-wry 2.10.1 / wry 0.54.4, with
objc2-web-kit 0.3.2 as the binding for anything Tauri does not expose.

Sources, all read on 2026-12-02 (no builds run):

- wry 0.54.4: `src/wkwebview/mod.rs`, `src/wkwebview/class/wry_web_view_ui_delegate.rs`,
  `src/wkwebview/navigation.rs`, `src/webview2/mod.rs`, `src/lib.rs`, `Cargo.toml`
- tauri 2.10.3: `src/webview/mod.rs`, `Cargo.toml`; tauri-runtime-wry 2.10.1: `src/lib.rs`, `Cargo.toml`;
  tauri-runtime 2.10.1: `src/webview.rs`
- objc2-web-kit 0.3.2: `src/generated/{WKWebView,WKPreferences,WKUIDelegate,WKFindConfiguration,WKFindResult}.rs`
- Apple WebKit headers, macOS SDK 27.0 (`xcrun --show-sdk-path`)/`WebKit.framework/Headers/*.h` —
  the `API_AVAILABLE(...)` annotations are where every minimum macOS version below comes from
- This repo: `apps/desktop/src-tauri/{Cargo.toml,Info.plist,Entitlements.plist,src/browser_preview.rs,src/canvas_browser.rs}`

Paths below are relative to the crate root inside `~/.cargo/registry/src/*/`.

Verdict key: **Tauri** = already exposed by Tauri/wry; **Public objc** = public WebKit API, reached
through `Webview::with_webview` + objc2-web-kit (the pattern `canvas_browser_screenshot.rs` uses);
**SPI** = WebKit private API; **Patch** = needs a wry/tauri change or a delegate proxy (see §7).

## Summary

| Feature | Verdict | API | Min macOS | Cost | WebView2 equivalent |
|---|---|---|---|---|---|
| Find-in-page (next/prev, case, wrap) | Public objc | `WKWebView findString:withConfiguration:completionHandler:` + `WKFindConfiguration` (`backwards`, `caseSensitive`, `wraps`) | 11.0 | S: add `WKFindConfiguration`, `WKFindResult` features to objc2-web-kit | Built-in Ctrl+F find bar (browser accelerator keys, on by default in wry); programmatic Find API in newer SDKs (version not checked) |
| Find: match count / highlight-all | SPI | `_countStringMatches:options:maxCount:`, `_findString:options:maxCount:` (WKWebViewPrivate); or JS walker that marks matches | — | M (JS) / S but private (SPI) | Find API reports match count |
| Page zoom | Tauri | `Webview::set_zoom(f64)` → wry `setPageZoom:`; already used in `canvas_browser.rs` | 11.0 | none | `ICoreWebView2Controller::put_ZoomFactor` (same Tauri call) |
| Zoom hotkeys (⌘+/⌘−/⌘0) | Not on macOS in wry | `WebviewBuilder::zoom_hotkeys_enabled` is Windows-only ("macOS … Unsupported") — Lotus must bind the keys and call `set_zoom` | — | S | `IsZoomControlEnabled` (what `zoom_hotkeys_enabled` sets) |
| Web Inspector: make inspectable | Tauri in debug; Public objc in release | wry calls `setInspectable:` + private KVC `developerExtrasEnabled` only under `cfg(any(debug_assertions, feature = "devtools"))`; Lotus does not enable tauri `devtools` | 13.3 (`inspectable`) | S | `AreDevToolsEnabled` |
| Web Inspector: open programmatically | SPI (wrapped by Tauri) | `Webview::open_devtools/close_devtools/is_devtools_open` → wry `[[wk _inspector] show]` — debug builds only unless tauri `devtools` feature | — | S (flip feature) | `OpenDevToolsWindow` (public) |
| Popups / `target=_blank` / `window.open` | Tauri (limited) → Patch for in-pane popups | `WebviewBuilder::on_new_window` (`unstable` feature, Lotus has it). No handler = every popup silently denied. `Create` must return a **WebviewWindow**, not a child webview | 10.11 | M (separate window) / L (in-pane, needs own `createWebView`) | `NewWindowRequested`, set `args.NewWindow` (opener kept) |
| OAuth popup needing `window.opener` | Tauri, only as a separate window | `NewWindowResponse::Create { window }` built with `with_webview_configuration(features.opener().target_configuration)`; `Allow` opens a bare NSWindow outside Tauri | 10.11 | M | same as above |
| Camera / mic prompt | **Patch** (wry auto-grants) | wry's `WryWebViewUIDelegate` implements `requestMediaCapturePermissionForOrigin:…` and always calls `WKPermissionDecision::Grant` | 12.0 | M (delegate proxy) | `PermissionRequested` (wry only auto-allows clipboard-read) |
| Geolocation | Public only on macOS 27; SPI before | `webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:` (not bound in objc2-web-kit 0.3.2); older: `_webView:requestGeolocationPermission…` SPI. Needs location usage string + entitlement | 27.0 (public) | M + plist/entitlement | `PermissionRequested` kind Geolocation |
| Web notifications | SPI only | no public WKUIDelegate method; WKUIDelegatePrivate `_webView:requestNotificationPermissionForSecurityOrigin:decisionHandler:` | — | L, private | `PermissionRequested` kind Notifications |
| Clipboard | Works with WebKit's built-in rules | `writeText` needs a user gesture; `readText` goes through WebKit's own paste-access UI. No WKUIDelegate hook | — | none | `PermissionRequested` kind ClipboardRead (wry auto-allows when `clipboard` attr set) |
| Element fullscreen (video) | Tauri (private KVC) / Public objc | Lotus enables `macos-private-api` → `wry/fullscreen` → `WKPreferences setValue:forKey:"fullScreenEnabled"`; public replacement `WKPreferences.elementFullscreenEnabled`; state via KVO on `fullscreenState` | 12.3 (pref) / 13.0 (state) | none today; S to go public | `ContainsFullScreenElementChanged` (host resizes) |
| Picture-in-Picture | Works by WebKit default on macOS (to probe); no public toggle | `allowsPictureInPictureMediaPlayback` is **iOS-only** in the header; `closeAllMediaPresentationsWithCompletionHandler:` ends PiP/fullscreen | 12.0 (close) | S | Chromium PiP (not checked) |

## 1. Find-in-page

- Public API: `- findString:withConfiguration:completionHandler:` `API_AVAILABLE(macos(11.0))`
  (WKWebView.h:524). Bound in objc2-web-kit as `findString_withConfiguration_completionHandler`
  (WKWebView.rs:818). `WKFindConfiguration` has only `backwards`, `caseSensitive`, `wraps`;
  `WKFindResult` has only `matchFound` (WKFindResult.h:37). It selects and scrolls to the next
  match. No count, no highlight-all, no "3 of 12".
- Lotus Cargo enables objc2-web-kit features `WKWebView`, `WKSnapshotConfiguration` only; add
  `WKFindConfiguration` and `WKFindResult`. Completion handler is a `block2::RcBlock`, same shape as
  the snapshot code.
- JS `window.find()` is a non-standard WebKit function with the same limits (selects one match).
- For a Chrome-like bar with a count: either the SPI `_countStringMatches:options:maxCount:` /
  `_findString:options:maxCount:` (WKWebViewPrivate, not in public headers — names from WebKit
  source, not verified here), or a JS text walker injected through the page-RPC that wraps matches
  in `<mark>`/CSS Custom Highlight API. JS is public and portable to WebView2; it mutates the DOM
  (or uses `CSS.highlights`, Safari 17.2+).
- Neither path conflicts with wry.

## 2. Page zoom

- wry `InnerWebView::zoom` → `self.webview.setPageZoom(scale_factor)` (wkwebview/mod.rs:933,
  comment "Available: macOS 11+"; header WKWebView.h:514 confirms `macos(11.0)`). Tauri:
  `Webview::set_zoom` (tauri webview/mod.rs:2061). Lotus already uses it in `canvas_browser.rs:395,611`.
- `pageZoom` reflows layout like Safari ⌘+; `setMagnification:` / `allowsMagnification` is the
  pinch-style scale (no reflow), also public.
- No getter in Tauri; read `pageZoom` via objc or track it Lotus-side.
- `zoom_hotkeys_enabled` / wry `with_hotkeys_zoom` is documented "macOS / Linux / Android / iOS:
  Unsupported" (wry lib.rs:1264-1275). Keyboard zoom must be Lotus hotkeys → `set_zoom`.
- Trap already known in repo: `getBoundingClientRect()` coordinates are in page CSS pixels after
  zoom (see `canvas_browser_screenshot.rs:24`).

## 3. Web Inspector

- wry, at creation (wkwebview/mod.rs:537-547), only under `cfg(any(debug_assertions, feature = "devtools"))`
  and `attributes.devtools`: `setInspectable(true)` if the selector exists (macOS 13.3+,
  WKWebView.h:691) **and** private KVC `developerExtrasEnabled` on WKPreferences.
- Tauri defaults `devtools` to `true` (`webview_attributes.devtools.unwrap_or(true)`,
  tauri-runtime-wry lib.rs:4997) but the code is compiled out of release builds unless the
  `devtools` cargo feature is on. Lotus `Cargo.toml` features: `unstable`, `protocol-asset`,
  `macos-private-api`, `image-png` — **no `devtools`**. So: dev builds inspectable; release not.
- Opening it: `open_devtools` / `close_devtools` / `is_devtools_open` call
  `[[webview _inspector] show|close|isVisible]` (wkwebview/mod.rs:900-930) — **SPI**, but already
  wrapped by Tauri (tauri webview/mod.rs:1972-2046).
- Release options: (a) enable tauri `devtools` (one line; pulls in the SPI calls — irrelevant
  outside the Mac App Store); (b) call public `setInspectable(true)` via `with_webview` and let the
  user attach from Safari ▸ Develop. Whether right-click "Inspect Element" appears with
  `inspectable` alone, without `developerExtrasEnabled`, was not verified — probe.
- Where the `_inspector` window docks for a *child* webview (inside its bounds vs. detached) was
  not verified — probe before exposing a button.
- WebView2: `AreDevToolsEnabled` (wry webview2/mod.rs:573) and `OpenDevToolsWindow` (:1749), both public.

## 4. Popups, `target=_blank`, `window.open`, OAuth

What wry does (`wry_web_view_ui_delegate.rs:139-262`), macOS only:

- wry always installs its own `WKUIDelegate` and implements
  `webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:`.
- **No handler → returns `nil`.** WebKit then drops the request: `window.open` returns null and
  `target=_blank` links do nothing. `browser_preview.rs` sets no `on_new_window`, so this is the
  current Preview behaviour (by code reading; confirm with one click on a `_blank` link).
- `NewWindowResponse::Allow` → wry builds a bare `NSWindow` + `WKWebView` with the passed
  configuration, outside Tauri (no label, no events, no IPC, no `on_navigation`), kept in a
  `Vec` until its window closes. Opener works, but Lotus cannot manage it.
- `NewWindowResponse::Create { window }` (tauri webview/mod.rs:240-256; `on_new_window` at :587,
  needs the `unstable` feature, which Lotus has) → tauri-runtime-wry looks up
  `windows.get(&window_id).webviews.first()` (lib.rs:4740-4770). So the popup **must be a
  `WebviewWindow`** (a new OS window). It cannot be a child webview in the Lotus window.
  On macOS the builder must use `.with_webview_configuration(features.opener().target_configuration)`,
  otherwise WebKit rejects a web view not created from the passed configuration.
- `NewWindowResponse::Deny` → `nil`.
- `NewWindowFeatures` gives size/position/opener; wry passes the URL as a `String` and Tauri
  re-parses it (parse failure → Deny).
- `javaScriptCanOpenWindowsAutomatically` defaults to YES on macOS (WKPreferences.h:45-47), so
  non-gesture `window.open` reaches the delegate too; filtering is Lotus's job.

Options for Lotus:

1. **Deny + navigate/new tab** (cheap): in `on_new_window`, return `Deny` and open the URL in a
   new Lotus Browser tab. Fine for links; **breaks OAuth/payment popups** that `postMessage` to
   or poll `window.opener`.
2. **Separate WebviewWindow** (medium): `Create { window }` with the opener's configuration.
   Opener works; session/cookies shared through the configuration's data store. Popup is a real
   macOS window, not a pane.
3. **In-pane popup with opener** (large): own `createWebView…` implementation (delegate proxy, §7)
   that builds a `WKWebView` from the passed configuration and attaches it to the Lotus window
   as a raw NSView — invisible to Tauri (no IPC, no labels, own lifecycle, own `_close`).
   Or a wry/tauri patch allowing `Create` with a child webview.

`window.close()` from a popup calls `webViewDidClose:`, which wry does not implement, so a popup
created via option 2/3 will not close itself unless Lotus adds it.

WebView2: `NewWindowRequested` (wry webview2/mod.rs:702), handled by the same `on_new_window`;
`Create` there needs the same environment as the caller.

## 5. Permission prompts

### Camera / microphone — wry grants everything

```rust
// wry 0.54.4 src/wkwebview/class/wry_web_view_ui_delegate.rs:127-137
#[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
fn request_media_capture_permission(&self, _webview, _origin, _frame, _capture_type, decision_handler) {
  (*decision_handler).call((WKPermissionDecision::Grant,));
}
```

- Every origin loaded in Preview/Canvas Browser gets camera and mic with no WebKit prompt. The
  only remaining gate is macOS TCC, and Lotus already holds mic TCC (Info.plist
  `NSMicrophoneUsageDescription`, entitlement `com.apple.security.device.audio-input`) for voice
  features. So any page can open the mic silently once the app has been granted mic. **Biggest
  risk in this document.**
- Camera: Info.plist has no `NSCameraUsageDescription` and Entitlements.plist has no
  `com.apple.security.device.camera`. TCC normally terminates a process that requests camera
  without the usage string — expected crash or denial on `getUserMedia({video:true})`; not run
  here, probe in a release build.
- The API is public, `API_AVAILABLE(macos(12.0))` (WKUIDelegate.h:165). Fix needs either a wry
  patch (handler hook) or the delegate proxy (§7) overriding this one selector to ask the user
  per origin. `cameraCaptureState` / `setCameraCaptureState:completionHandler:` (macOS 12) can
  drive a "recording" indicator and a stop button.

### Geolocation

- Public delegate method only from **macOS 27.0** (WKUIDelegate.h:302,
  `requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:`); objc2-web-kit 0.3.2
  does not bind it (declare it by hand in the proxy). Earlier macOS: SPI only.
- Also needs `NSLocationUsageDescription` and `com.apple.security.personal-information.location`
  (absent today). Without them expect the request to fail.

### Notifications

- No public WKWebView/WKUIDelegate API on macOS. WebKit has a private
  `_webView:requestNotificationPermissionForSecurityOrigin:decisionHandler:` (name from WebKit
  source, not verified). Treat as **not possible publicly**; pages see permission not granted.

### Clipboard

- No delegate hook. WebKit's own rules apply: write needs a user gesture; read uses WebKit's
  built-in paste-access UI. Nothing in wry overrides this on macOS. (On Windows wry auto-allows
  `CLIPBOARD_READ` when the `clipboard` attribute is set, webview2/mod.rs:497-514.)

### Other delegate gaps (same class)

wry's UIDelegate implements only three methods: open panel, media capture, createWebView. Per
WKUIDelegate.h:118/134/152, unimplemented panels behave as:

- `alert()` → returns immediately as if OK (no dialog shown)
- `confirm()` → `false` (Cancel)
- `prompt()` → `null` (Cancel)

So pages that confirm a destructive action ("Leave site?", "Delete?") silently get "Cancel".
Adding real dialogs = the same delegate proxy.

## 6. Fullscreen video and Picture-in-Picture

- Lotus enables tauri `macos-private-api`, which turns on `wry/fullscreen`
  (tauri-runtime-wry Cargo.toml `macos-private-api = ["wry/fullscreen", …]`), so wry sets private
  KVC `fullScreenEnabled` on WKPreferences (wkwebview/mod.rs:386-388). Element fullscreen should
  already work.
- Public replacement: `WKPreferences.elementFullscreenEnabled` `API_AVAILABLE(macos(12.3))`
  (WKPreferences.h:82), bound as `setElementFullscreenEnabled`. Set it through
  `with_webview` → `configuration().preferences()`; drops one private-key dependency.
- `fullscreenState` (KVO, macOS 13.0, WKWebView.h:642) tells Lotus when to hide chrome or
  re-sync bounds. Not verified: whether a **child** webview returns to the right frame after
  exiting fullscreen when Lotus moved/parked it meanwhile — probe.
- PiP: `allowsPictureInPictureMediaPlayback` is `API_AVAILABLE(ios(9.0))` only
  (WKWebViewConfiguration.h:188). On macOS there is no public toggle; WebKit's default is
  expected to allow the PiP control — not verified, probe with a `<video>` page.
- `closeAllMediaPresentationsWithCompletionHandler:` (macOS 12.0, WKWebView.h:368) exits
  fullscreen and PiP. Call it in `pause_all_media` / before `close_webview`'s `_close`, or a PiP
  window can outlive a hidden or closed Preview.

## 7. How to add delegate behaviour without breaking wry

wry sets `webview.setUIDelegate(Some(wry_delegate))` at creation (wkwebview/mod.rs:599-602) and
keeps it alive in `InnerWebView.ui_delegate`. Replacing it outright loses wry's file-open panel
and Tauri's `on_new_window`. Options:

- **Delegate proxy** (no fork): a small `define_class!` NSObject that implements only the
  selectors Lotus wants (media capture, alert/confirm/prompt, geolocation, `webViewDidClose:`),
  overrides `respondsToSelector:` and `forwardingTargetForSelector:` to pass everything else to
  the original `UIDelegate`, and is installed via `with_webview` right after creation. WebKit
  reads which methods the delegate implements when `setUIDelegate:` is called, so the proxy must
  be complete before it is set. `UIDelegate` is a weak property: Lotus must keep the proxy alive
  (per-label map, dropped in `close_webview`).
- **wry patch**: add hooks (`with_permission_handler`, dialog handlers) upstream or in a
  `[patch.crates-io]` fork. Cleaner, costs a maintained fork.
- **Runtime method replacement** on the `WryWebViewUIDelegate` class: possible but fragile; not
  recommended.

## 8. Other wry 0.54 traps that bite these features

1. **Drop leak** (already handled): `impl Drop for InnerWebView` calls `webview.retain()` and
   `manager.retain()` (wkwebview/mod.rs:1396-1416); Lotus calls WebKit `_close` first. A popup
   window from `Allow`, or any WKWebView Lotus creates itself (option 3), needs the same treatment.
2. **Panics inside `createWebView…`**: `request.URL().unwrap()`, `webview.window().unwrap()` and
   `current_window.screen().unwrap()` run before the handler (wry_web_view_ui_delegate.rs:150-154).
   A popup from a webview whose window has no screen, or a request with no URL, panics inside an
   Objective-C callback (abort). Only reached when a handler is set — i.e. as soon as Lotus adds
   `on_new_window`. Not reproduced; worth a guard test.
3. **`Create` cannot target a child webview** (tauri-runtime-wry lib.rs:4740: `webviews.first()`
   of a window).
4. **Downloads cancelled silently** without an `on_download` handler (navigation.rs:67-73) — a
   popup that is really a file download disappears.
5. **Inspector and fullscreen use private keys** (`developerExtrasEnabled`, `fullScreenEnabled`,
   `_inspector`); fine outside the Mac App Store, but each has a public replacement
   (`inspectable`, `elementFullscreenEnabled`) except opening the inspector.
6. **Zoom hotkeys are Windows-only** in wry; macOS needs app-level keys.
7. **Release vs debug divergence**: inspector exists in `tauri:dev` and vanishes in the release
   bundle unless `devtools` is enabled — a "works in dev" trap.

## Open probes (one round each, before implementing)

- Click a `target=_blank` link and call `window.open` in Preview: confirm both are no-ops today.
- Release build, page calling `getUserMedia({audio:true})`: confirm silent grant.
- Release build, `getUserMedia({video:true})`: crash vs. denial without `NSCameraUsageDescription`.
- `inspectable = true` without `developerExtrasEnabled`: is "Inspect Element" in the context menu?
- `_inspector show` on a child webview: where does it dock?
- `<video>` PiP and fullscreen in a child webview; bounds after exiting fullscreen.
