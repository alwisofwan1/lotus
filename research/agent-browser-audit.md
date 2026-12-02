# Agent browser architecture audit vs open-source agent browsers

Research note, 2026-12-02. Lotus task `task_34ee16072983`.

**Question.** How does Lotus's agent browser layer compare with open-source agent browsers, and what
architecture should (1) agent screenshots, (2) record-to-Playwright-test and (3) an agent verify loop
build on?

**Method.** Lotus side: read the code at this commit (paths relative to `apps/desktop/`). Other side:
the projects' own repos and docs, fetched 2026-12-02. Most READMEs show no release dates, so dates
come from release notes or first-party blog posts where they exist. One claim (Playwright MCP emits
code per action) was checked by running the Playwright MCP server.

---

## 1. Lotus today

| Concern | How Lotus does it | Where |
|---|---|---|
| Engine | Native WKWebView child webviews via wry. Not Chromium, so no CDP. | `src-tauri/src/browser_preview.rs` |
| Read | Injected JS (`canvas-inspect.js`) builds a "Playwright-MCP-style" role + name tree with `[ref=eN]` on interactive elements. Caps: 12,000 chars, 200 refs. Refs carry an epoch and go stale on page change. | `scripts/browser/canvas-inspect.js` header, lines 1-25, 361-377 |
| Screenshot | `WKWebView.takeSnapshotWithConfiguration` called from Rust through `with_webview`, with no page eval. Taken on every `lotus_browser_snapshot` and written to `<state>/canvas-screenshots/<label>.png`. That is **one file per browser, overwritten each time**, swept after 24 h. A parked or hidden webview gives no image. Viewport only. Element crop exists (`crop_png_to_region`), but only annotations use it. | `src-tauri/src/canvas_browser_screenshot.rs`, `browser_read.rs` 194-236, `api_server/handlers/browser.rs` 592-640 |
| Act | Ref-based `click/type/fill_form/select_option/press_key/scroll/hover`. Hover also works by visible text. Values go through the native setter plus synthetic `input`/`change`/`KeyboardEvent`. These are **untrusted DOM events** (`isTrusted === false`), not OS input. Each action returns a fresh snapshot and waits for the DOM to settle (quiet 400 ms, capped at 2.5 s). | `canvas-inspect.js` 379-430, `preview-agent.js` |
| Navigate / wait | `navigate/back/forward/reload` go through the frontend's address bar, as if the human typed. `wait_for` matches `text`/`textGone` and returns only ok and the time taken. | `src-tauri/src/browser_agent_nav.rs` |
| Logs | A document-start init script wraps console, errors, fetch and XHR, redacts secret-looking strings, and pages results with a `since` cursor. | `scripts/browser/canvas-collector.js` |
| Human control | Settings mode `off/read/act`. Local sites are always trusted, other sites are listed. An untrusted site asks once in the browser bar ("Allow here" lasts until a different site commits). Password, payment and file steps ask **every time**. An eye in the bar shows activity and pauses the agent. A named cursor glides to the target before acting, drawn in a closed shadow root that the snapshot never sees. | `browser_agent_policy.rs`, `browser_agent.rs`, `browser_read.rs` |
| Safety plumbing | Page data is fenced in nonce-tagged `UNTRUSTED WEB CONTENT` markers. Actions carry idempotency keys, so a retry never clicks twice. Cookie jars: a Chat/Code Preview uses the human's jar (the agent acts signed in as them), and a Canvas node uses a separate agent jar. | `lotus-mcp-server.mjs` 2140-2290, `browser_action_ledger.rs`, `browser_targets.rs` |
| Human → agent | Annotation: the human picks a region and the agent gets a cropped screenshot (ADR 0013). | `docs/adr/0013-…` |

Missing today: a standalone screenshot tool, full-page capture, coordinate actions, file upload, dialog
handling, multi-tab, tracing or video, record/replay, test generation, and assertions.

---

## 2. Open-source agent browsers (state as of 2026-12)

### Microsoft Playwright MCP — `github.com/microsoft/playwright-mcp`
- **Read:** the Playwright accessibility snapshot (YAML) with refs, plus `browser_find`. "No vision model needed".
- **Act:** `target` = "exact target element reference from the page snapshot, or a unique element
  selector". `--caps=vision` adds coordinate tools (`browser_mouse_click_xy` and others).
- **Screenshot:** `browser_take_screenshot` with `target`, `element`, `type`, `filename`, `fullPage`, `scale: css|device`.
- **Record / test generation:** each tool response includes the Playwright code it ran (`--codegen
  typescript|python|java|csharp|none`). Checked 2026-12-02: navigate returned
  ``await page.goto('https://example.com');`` and a click returned ``await page.locator('a').click();``.
  `--caps=testing` adds `browser_verify_element_visible`, `browser_verify_text_visible`,
  `browser_verify_list_visible`, `browser_verify_value` and `browser_generate_locator`.
  `--caps=devtools` adds tracing, video (`browser_start_video` and related), `browser_start_recording`
  and `browser_annotate`.
- **Human control:** `--extension` attaches to the user's running Chrome/Edge. `--allowed-origins` and
  `--blocked-origins` are "not a security boundary". `--secrets` masks values in output ("a convenience
  and not a security feature"). There is no per-action consent.
- **CDP:** none for its own browsers. Playwright drives Chromium, Firefox and WebKit through its own
  protocols. `--cdp-endpoint` is only for attaching to Chromium.

### Playwright itself (relevant features)
- **ARIA snapshots** (v1.49): `expect(locator).toMatchAriaSnapshot()` matches a YAML template as a
  constraint (partial match). Updated with `-u` / `--update-snapshots`. "Same across browsers"
  ([docs](https://playwright.dev/docs/aria-snapshots)). `page.ariaSnapshot()` with `'ai'` refs plus
  `page.getByRef()` arrived in 1.64 ([release notes](https://playwright.dev/docs/release-notes); latest listed is 1.65).
- **Codegen:** records a session into a test, "prioritizing role, text and test id locators". It records
  assertions (`assert visibility`/`text`/`value`) and supports `--save-storage`/`--load-storage`. It always
  launches its own browser ([docs](https://playwright.dev/docs/codegen)).
- **Test Agents** (v1.56): planner writes `specs/*.md`, generator writes `tests/*.spec.ts` and
  "verifies selectors and assertions live", healer repairs failing tests. Set up with
  `npx playwright init-agents --loop=vscode|claude|codex|opencode`. A `tests/seed.spec.ts` sets up the page
  ([docs](https://playwright.dev/docs/test-agents)).
- **WebKit:** Playwright's WebKit is built from WebKit main with patches. It "doesn't work with the
  branded version of Safari" ([docs](https://playwright.dev/docs/browsers)). `connectOverCDP` is
  "only supported for Chromium-based browsers" ([API](https://playwright.dev/docs/api/class-browsertype)).
  **So Playwright cannot attach to Lotus's WKWebView.**

### browser-use — `github.com/browser-use/browser-use` (1.0.x)
- **Read:** a CDP-built enhanced DOM tree (`DOMSnapshot.captureSnapshot`, per-node position, opacity,
  paint order, listeners, ARIA) with numeric element indices. Screenshots are optional (`use_vision`).
  An `ultrafast` mode "acts on accessibility-tree ids".
- **Act:** by index (`bu.click(41)`). In 1.0 the model writes Python against helpers **plus raw CDP**.
- **CDP:** left Playwright for raw CDP (`cdp-use` bindings) on 2025-08-20. Reasons: latency through the
  Node relay, state drift, and full-page screenshot crashes above 16,000 px
  ([post](https://browser-use.com/posts/playwright-to-cdp)). Chromium only.
- **Record/replay:** none in the OSS library. Cloud "recordings" and audit logs exist.
- **Human control:** "human approval for sensitive steps" is an Enterprise feature. A cloud live-view
  link lets a human take over.

### Stagehand (Browserbase) — `github.com/browserbase/stagehand` (docs at v4)
- **Read:** "hybrid accessibility-tree trimming". `observe` returns selectors.
- **Act:** `act` (natural language), `extract`, `observe`, plus Playwright-like `page.locator()`.
  "Deep locators" reach iframes and closed shadow DOM.
- **Caching / replay:** v3 (2025-10-29) "automatically caches discovered elements and actions that you
  can reuse" without LLM calls, and AI is called again only when a step breaks (self-healing)
  ([blog](https://browserbase.com/blog/stagehand-v3)). v4 offers server-side `cache: true`.
- **CDP:** v3 "removes the Playwright dependency", is CDP-native, and works with "any driver built on
  the Chrome DevTools Protocol". Local runs need Chrome.
- **Takeaway for Lotus:** cache-then-heal is the record/replay model built for agents. A recorded step
  holds a selector plus an intent, and the intent is used only when the selector fails.

### Vercel agent-browser — `github.com/vercel-labs/agent-browser`
- Native Rust CLI with one background daemon per `--session`, talking **CDP**. Default engine is Chrome
  for Testing. Also offers `--cdp`/`--auto-connect` to a running Chrome, Lightpanda, Firefox, iOS
  Simulator Safari, and cloud providers.
- **Read:** `snapshot` (`-i` = interactive only) with `@eN` refs. **Act:** refs, CSS, text, XPath, or
  `find role button click --name "Submit"`. A click **fails** if the target is hidden, disabled,
  off-viewport or covered, instead of reporting success.
- **Capture:** `screenshot`, `pdf`, `record` (video up to 60 fps), `diff`, `trace`.
- **Human control:** `confirm`/`deny`, action policies, domain allowlists, an auth vault and "content
  boundaries". These are documented only at link level on the pages fetched.

### Chrome DevTools MCP — `github.com/ChromeDevTools/chrome-devtools-mcp`
- 63 tools on Puppeteer, Chrome only ([tool reference](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md)).
- **Read:** `take_snapshot` (a11y tree with `uid`s, `verbose`, `filePath`). **Act:** `click {uid}`,
  `fill_form`, `upload_file`, `handle_dialog`, `click_at` (coordinates).
- **Screenshot:** `take_screenshot {uid?, fullPage?, format png|jpeg|webp, quality, filePath}`.
- **Debugging depth** no one else has: performance traces with insights, `lighthouse_audit`,
  heap snapshots, `screencast_start/stop` (mp4), network mocks, CSS styles.
- Record/replay: none. Human control: attach to a running Chrome.

### Tauri / WKWebView automation (the only route that fits Lotus's engine)
- Apple ships no WebDriver for WKWebView, so `tauri-driver` covers only Windows and Linux. On macOS,
  WebdriverIO's Tauri service runs an **embedded** WebDriver server inside the app
  (`tauri-plugin-wdio-webdriver`, debug builds, port 4445)
  ([Tauri docs](https://v2.tauri.app/develop/tests/webdriver/), [crate](https://docs.rs/crate/tauri-plugin-wdio-webdriver/1.3.0/source/README.md)).
  Same idea as Lotus: drive the webview from inside the app.

### Comparison

| | Read | Act | Screenshot | Record / tests | Human in control | Engine dependence |
|---|---|---|---|---|---|---|
| **Lotus** | JS a11y tree + refs + auto screenshot | refs, synthetic DOM events | viewport, inside snapshot only | none | **strongest**: mode, per-site ask, sensitive ask-always, eye/pause, visible cursor | WKWebView, no CDP |
| Playwright MCP | Playwright aria snapshot + refs | refs/selectors, opt-in coords | full tool, fullPage, element | code per action, verify tools, trace/video | extension mode; origins list | Playwright protocols (Cr/FF/WK) |
| browser-use | CDP DOM + indices, optional vision | index, Python + raw CDP | yes | none (OSS) | Enterprise approvals, live view | Chromium/CDP |
| Stagehand | hybrid a11y trim | NL `act`, selectors | Playwright-like | **cache + self-heal** | none built in | Chromium/CDP |
| agent-browser | snapshot + `@eN` | refs, semantic `find` | screenshot, pdf, diff | video, trace, diff | confirm/deny, policies | CDP (+ some others) |
| DevTools MCP | a11y + `uid` | uid, coords | full tool | perf trace, screencast | attach to Chrome | Chrome/Puppeteer |

---

## 3. Strengths and gaps

**Strengths (unusual in this field)**
1. **Consent model.** No OSS tool has Lotus's mix of mode, per-site ask-once, sensitive steps that always
   ask, a pause eye and a visible named cursor. Playwright MCP calls its own origin list "not a security
   boundary". browser-use puts approvals in Enterprise.
2. **Agent in the human's real session.** The Preview uses the human's own jar, the agent acts where the
   human watches, and the human can annotate back (ADR 0013). Only Playwright MCP `--extension` and
   agent-browser `--auto-connect` come close, and both are Chrome-only.
3. **Same agent contract.** The ref + epoch + fresh snapshot after each action matches Playwright MCP's
   conventions, so agents trained on those tools fit Lotus with no new prompting.
4. **Prompt-injection fencing** (nonce markers) and **at-most-once actions** (idempotency ledger). Neither
   appears in the OSS READMEs.
5. **Native screenshots without page JS.** They work even when the page's script channel is broken.

**Gaps**
1. **No CDP and no Playwright attach.** This is structural: every OSS tool's record, trace, video and
   test features sit on CDP or Playwright's own protocol, and neither reaches WKWebView. Lotus must
   build its own or hand work off to a real Playwright browser.
2. **Synthetic events.** `isTrusted === false`. Sites that check it (some sign-in, payment and anti-bot
   flows) and native behaviour (focus rings, `:hover`, which the tool already admits) differ from a
   human's input. Playwright and CDP tools send real input events. agent-browser's "fail if covered"
   check has no Lotus equivalent.
3. **Screenshots.** Not a tool, viewport only, one overwritten file per browser (so no before/after),
   nothing when the webview is parked or hidden, and no element or full-page option.
4. **No record/replay and no test output.** Playwright MCP emits code per action and Stagehand caches.
   Lotus actions leave nothing reusable.
5. **No assertions or verify primitive.** `wait_for` returns a bool, and nothing compares snapshots.
6. **Debug depth.** Logs only. No performance trace, network body, dialog handling, upload or multi-tab.
7. **The a11y tree is home-made JS** (12 KB / 200 refs). Playwright's aria snapshot is also injected JS
   and browser-agnostic, but it is battle-tested and is the format `toMatchAriaSnapshot` asserts on.

---

## 4. Architecture options

### (1) Agent screenshot tool

| Option | What | Pros | Cons |
|---|---|---|---|
| **A. `lotus_browser_screenshot` on the existing native path** | New read-mode tool → `/v1/browser/read` `command: "screenshot"` → `capture_webview_png`. Params: `ref` (crop with the existing `crop_png_to_region` plus the element rect from the page), `fullPage`, `filename`. Unique timestamped files, kept 24 h. Return the path, and optionally MCP `image` content. | Reuses tested code. No page JS needed for the viewport. Same consent gate (`Need::Read`). | Full page needs extra work: WKWebView `createPDF(configuration:)` (macOS 11+) rasterised, or scroll-and-stitch (fragile with sticky headers). Parked webviews still cannot capture. |
| B. Keep it inside `snapshot`, add `screenshot: false|true|"only"` | Smaller change | No new tool | Agents look for a screenshot tool by name (every OSS tool has one). The overwrite problem stays. |
| C. Capture parked webviews off-screen | Un-park to a hidden off-screen frame at real size for the capture | Works when the Preview is hidden | Moves native bounds behind the human's back. Re-attach cost (see the hidden-pane notes). Defer. |

**Recommend A**, viewport and `ref` first, then `fullPage` through `createPDF` behind a spike. Fix the
overwrite: name files `<label>-<seq>.png` so that before and after both survive. That fix is a
prerequisite for (3).

### (2) Record a human's flow in the Lotus Browser → Playwright test

| Option | What | Pros | Cons |
|---|---|---|---|
| **A. In-page recorder → neutral step log → codegen** | Document-start init script (same pattern as `canvas-collector.js`), active only while the human presses Record. It listens in the capture phase for `click`, `input`/`change` (debounced to a final value), `keydown` Enter/Escape and `submit`, and Rust adds navigation. Each step gets a **locator chosen by Playwright's priority**: `getByTestId` → `getByRole(role,{name})` → `getByLabel` → `getByPlaceholder` → `getByText` → CSS, using the `roleOf`/name code already in `canvas-inspect.js`. A pick mode adds assertions (`toBeVisible`, `toHaveText`, `toHaveValue`, and `toMatchAriaSnapshot` of the region). The step log (JSON) is written to `.spec.ts`. | The human records in the browser they already use, signed in, with the annotation UI nearby. No new engine. The JSON log is reusable: Stagehand-style replay in Lotus *and* export. | Locators come from our role/name code, not Playwright's engine. They can be wrong (not unique, or different names). Password values must never be recorded: write `process.env.X` placeholders, reusing the `Sensitive` classification. Auth state: the user jar's cookies must not be exported. |
| B. Launch real `npx playwright codegen` | Open Playwright's own browser (WebKit for closest parity) at the same URL, with `--load-storage` | Real Playwright locators and assertions, zero recorder code | A separate window and a separate login, outside Lotus's consent UI. It is not "recording in the Lotus Browser". |
| C. Agent-driven: Playwright Test Agents | Hand the human's intent (or the A log) to `init-agents` planner/generator, which drives a real Playwright browser and writes verified tests | Locators verified live by Playwright, and the healer maintains them | Needs a Playwright browser and its own auth, and costs model calls |

**Recommend A + a C-style check**: record in Lotus (A), then *verify the generated spec by running it
once in headless Playwright WebKit* (or hand failures to Playwright's healer agent). That verify step
covers A's main weakness, home-made locators. Keep the step log as the source of truth so that later
Lotus replay (with re-locating by intent on failure, as Stagehand does) uses the same data. B is a
zero-cost escape hatch to document, not to build.

### (3) Agent verify loop after it edits code

| Option | What | Pros | Cons |
|---|---|---|---|
| **A. In-Lotus check primitive: `lotus_browser_verify`** | One call after an edit: wait for the dev server/HMR (or `reload`), `wait_for` load, then return **new** console errors and failed requests since a cursor taken before the edit, a **diff of the a11y snapshot** vs the pre-edit one, before/after screenshot paths, and optional `expect` checks (text visible, ref value, aria-template contains). | Fast. The human sees it happen in their Preview. Uses only what Lotus already has (logs cursor, snapshot, screenshot). Fits the consent model (read mode). | Not reproducible or CI-equivalent. Depends on the page state the human left. Synthetic events for any steps. |
| B. Run Playwright tests headless | The agent runs the project's `playwright test` (or the specs from (2)) | Reproducible and the same as CI, with real input events, traces and `toMatchAriaSnapshot` | Needs tests and a Playwright install, and the human sees nothing in Lotus unless results are surfaced |
| C. Visual diff only | Before/after screenshot comparison | Simple, catches layout regressions | Noisy (animations, fonts), and says nothing about behaviour |

**Recommend two tiers**: A as the default inner loop (seconds, visible, no setup), and B as the gate when
the project has Playwright tests, with the generated specs from (2) closing the loop: *record once
→ spec → every later edit runs it*. Put the diff and checks in Rust/JS, not in the prompt, so the agent
gets a short verdict ("2 new errors, button 'Save' gone") instead of two 12 KB trees.

### Cross-cutting follow-ups (not chosen, worth a spike)
- **Trusted input:** send real `NSEvent` mouse and key events to the WKWebView (as a human's input
  arrives) instead of DOM events. Unverified for WKWebView child webviews. It needs a probe before any
  design. It would fix gap 2 and make recorded and replayed flows behave like a human's.
- **Actionability checks** (agent-browser style): refuse a click when the element is covered, disabled or
  off-viewport, using `elementFromPoint` at the cursor target, before reporting success.
- **Align the snapshot format with Playwright aria YAML**, so a Lotus snapshot can be pasted into
  `toMatchAriaSnapshot` unchanged. That makes (2) and (3) share one format.

---

## Sources (fetched 2026-12-02)
- Playwright MCP README — https://github.com/microsoft/playwright-mcp (and raw README for the `--caps` tool lists); behaviour checked live
- Playwright docs — test-agents, codegen, aria-snapshots, browsers, release-notes, class-browsertype (https://playwright.dev/docs/…)
- browser-use README — https://github.com/browser-use/browser-use; "Closer to the Metal: Leaving Playwright for CDP", 2025-08-20 — https://browser-use.com/posts/playwright-to-cdp
- Stagehand README — https://github.com/browserbase/stagehand; "Launching Stagehand v3", 2025-10-29 — https://browserbase.com/blog/stagehand-v3
- agent-browser README — https://github.com/vercel-labs/agent-browser; site https://agent-browser.dev
- Chrome DevTools MCP — https://github.com/ChromeDevTools/chrome-devtools-mcp and docs/tool-reference.md
- Tauri WebDriver — https://v2.tauri.app/develop/tests/webdriver/; tauri-plugin-wdio-webdriver — https://docs.rs/crate/tauri-plugin-wdio-webdriver/1.3.0/source/README.md
- Lotus code at commit 43edb67 (paths in §1)
