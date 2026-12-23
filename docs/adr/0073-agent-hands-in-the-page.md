# 0073 — An agent acts in a page with scripted hands, and never takes the human's keyboard

- **Status:** Accepted (2026-12-23)
- **Deciders:** maintainer
- **Related:** ADR-0071 (one browser lifecycle), ADR-0012 (Canvas Browser Node)

An agent's click was `el.click()` and its typing set `value`. Menus that open on `pointerdown`, rich
text editors, and keys such as Tab did nothing, and the reply still said "ok". A click on a disabled
or covered button said "ok" too. Text inside a shadow root or an iframe was not visible to the agent.

Two ways to do better: native input events sent to the WKWebView, or a full event sequence made by a
script in the page. Native events need the page on screen and in front, and they move the keyboard;
an agent's page must also work while it is parked (ADR-0071).

**Decision.**

- **Scripted hands.** `scripts/browser/page-hands.js` sends the whole pointer, mouse and focus
  sequence, types through `execCommand` (so editors see real `beforeinput`/`input`), and does itself
  what a browser does for a key, because a scripted key event has no default action. Preview, Code
  pane and Canvas share the file. The events are not `isTrusted`: a page that checks this, or needs a
  user gesture, still wants the human.
- **Say why, do not pretend.** Before a step the script checks that the element is enabled and that
  its point is not covered. It waits up to 0.9 s for that, then refuses and names the cause. A click
  that changed nothing says so.
- **Steps in one call.** `lotus_browser_run` sends up to 20 steps. Each goes through the same `act`
  as a single one, so the trust, password, payment and file gates hold for every step. The human's yes
  covers only the step they saw: the page checks again at the moment it acts.
- **The keyboard stays with the human.** `el.focus()` in a page makes WebKit take the window's first
  responder, so an agent typing in the Preview took the keyboard from the chat box. While an agent
  uses a page, `lifecycle/keyboard.rs` turns on WebKit's `_setShouldSuppressFirstResponderChanges:`.
  The page still believes it has focus; a human's own click still takes it. This is a private
  selector: it is looked up first, and without it the old behaviour returns.

Measured in a standalone WKWebView on macOS 27, on screen and parked, with a Radix menu, a React
input and ProseMirror.

**Not done:** frames of another site (WebKit gives no access from the page), and a free `evaluate`
tool, which would step around every gate.
