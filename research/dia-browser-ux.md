# How Dia works: tabs, command bar, chrome, page-aware AI

Research for Lotus Tasks `task_7486a1c2849c`. Written 2026-12-02.

**Question.** Which interaction patterns make Dia (The Browser Company, owned by Atlassian
since October 2025) feel clean and seamless? Which ones fit the Lotus Browser: a single-page
browser shown beside a Chat (the Preview) and beside Code panes, used by developers who work with
AI agents?

**Scope.** We adopt ways of working, never Dia's look, logo or brand.

**Sources.** The main source is Dia's own release log: [changelog][cl] and [updates][up], read
2026-12-02, covering macOS 0.43 (Aug 2025) to 1.59 (Nov 30, 2026) and Windows 1.0 to 1.8. The
company's own statements come from the [2025 letter to Arc members][letter] and a Browser Company
design post quoted by [Thurrott][thurrott-vision]. Launch-era reviews are [TidBITS][tidbits] and
[TechCrunch][tc-arc]. Corporate context is from the [Atlassian investor release][atl].

**Gaps.** Dia's help centre (`/help`) did not render any articles for an automated reader. Where
only a third-party source or a launch review supports a claim, the text says so.

## Context: what Dia is trying to be

- **Familiar first.** Arc failed with most people because it was "simply too different, with too
  many new things to learn, for too little reward". The company called this the *novelty tax*. Dia
  is meant to "hide complexity behind familiar interfaces". An advisor's framing: Arc was a
  saxophone, Dia should be a piano. ([letter][letter], 2025-05-26)
- **Minimal core UI.** "We tend to err on the side of minimalism in the core UI, even if difficult
  to achieve". The goal is that "anyone [can] switch to Dia at 10am on a Tuesday morning".
  ([Thurrott quoting The Browser Company][thurrott-vision], 2025-06-18)
- **Chat with tabs is the core value.** The 2025 letter says chatting with tabs is used by a large
  share of daily users. ([letter][letter])
- **Arc features return slowly, behind defaults.** "Dia + Arc = snappier, smarter, simpler by
  default w/ Pro mode" (Josh Miller, quoted by [TechCrunch][tc-arc], 2025-11-03). After that,
  pinned tabs, sidebar tabs, Focus Mode and custom shortcuts came back one at a time (see below).
- **Now a browser for work.** Atlassian completed the acquisition on 2025-10-21 ([release][atl]).
  The 2026 marketing is about work context: "reads between the tabs", connected tools, Live Work,
  and Splits that remember their layout ([diabrowser.com][home]). These are later additions.

## Patterns

Each pattern lists what Dia does, why it works, and how well it fits Lotus.

### 1. Tabs: familiar by default, power features opt-in

**What Dia does**

- At launch (June 2025) Dia had plain top tabs only, like a stripped-down Chrome. Reviewers missed
  Arc's sidebar ([TidBITS][tidbits]).
- Since then it has added:
  - A sidebar/top-tabs switch whose preference persists (mac 1.25, Apr 2026).
  - Pinned tabs and Favorites, selected with ⌘1–9. ⌘⇧D pins a tab to Favorites (mac 1.54).
    ⌘↩ returns a pinned tab to its base URL (mac 1.4.0, Nov 2025).
  - Named tab groups. A new group asks for a name (1.13.1, Jan 2026). Groups can nest up to eight
    levels (mac 1.57 / win 1.6, Nov 2026), with an option to open new tabs inside the current
    group.
  - Hover actions on a tab: Pin, Bookmark, Split with Tab, Open Chat (1.7.0, Dec 2025).
  - Automatic archiving of inactive tabs (win 1.7).
- Split view: the nav-bar split button or "Open as Split" (1.4.0, Nov 2025). Option-click or
  ⌥↩ in the command bar opens a split ([TidBITS][tidbits]). Each pane has its own nav bar
  (mac 1.20, Feb 2026).

**Why it works.** A new user meets a browser they already know. Power users find structure when
they look for it, and every power feature is one action away from a tab (hover, a shortcut, or the
split button).

**Fit for Lotus: partial.**

- Lotus already has a page model: one page per browser, and the pane layout does the work of
  splits. Adding a tab strip would add exactly the chrome Dia avoids. We cannot copy Arc's sidebar
  either, because there is no room for it beside a Chat.
- **Adopt**
  - A *home URL* per browser, similar to Dia's pinned base URL. For example, the dev server root,
    with one shortcut to go back to it. This fits a single-page browser that keeps drifting away
    from `localhost:3000`.
  - An "open beside" action that opens a link in a second Lotus browser pane, like Dia's
    split-from-link. Use it instead of adding tabs.
- **Defer.** Tabs and groups, until single-page plus panes is shown to be a real limit.

### 2. The address bar is a command bar that routes intent

**What Dia does**

- One field (⌘L) handles URLs, search, AI questions and commands. Dia uses machine learning "so
  the right action (a Google search, an AI answer, or a site visit) happens automatically".
  "You get the result you were looking for without thinking: it just works."
  ([Thurrott][thurrott-vision])
- Explicit overrides exist for when the router guesses wrong: send to Chat, or send to Google
  Search (mac 1.22, Mar 2026). Third-party cheat sheets give these as ⌃⌘↩ and ⇧⌘↩.
- The command bar also:
  - Accepts @-mentions, through a mention toolbar (1.0.1, Oct 2025).
  - Shows bookmarks (1.7.0) and the default search engine in its suggestions (0.47).
  - Runs `new …` actions that create documents or tickets (1.8.0).
  - Offers suggestions during a user's first week (mac 1.20).
  - Keeps site-search keywords that start with @ apart from tab mentions (win 1.8, Nov 2026).

**Why it works.** One place to type, with no choice to make up front. The automatic guess has a
visible escape hatch, so the user never has to work against it.

**Fit for Lotus: strong, applied narrowly.**

- Today the Lotus address bar shows the title and full address, which is a passive field.
- **Adopt**
  - On focus, the bar accepts a URL, a bare `:3000` or `localhost` path, or a search.
  - A modifier+Enter sends the typed text, plus the current page as context, to the Chat beside
    the browser. That is Dia's "send to Chat" escape hatch, aimed at our Chat.
  - Suggestions come from recent URLs in this project and running dev servers. That is Dia's
    bookmark suggestions, applied to a developer setting.
- **Avoid.** Guessing intent silently with a model. A developer typing `localhost:5173/api` must
  never get an AI answer. Route deterministically (URL-like text navigates, everything else goes
  to search) and make AI explicit through the modifier.

### 3. Minimal chrome; controls appear on hover; Focus Mode

**What Dia does**

- Collapsing the sidebar fully enters Focus Mode (1.5.0). ⌘S toggles Focus Mode for both
  layouts (1.3.1).
- Focus Mode "hides the sidebar or top tabs to give pages more room, showing controls on hover and
  working with split view" (win 1.3, Oct 2026).
- The latest release keeps the sidebar toggle in a fixed place and shows window controls in Focus
  Mode (mac 1.59, 2026-11-30). This is a correction: hiding too much made the window hard to steer.
- Tab hover shows previews and actions (1.7.0, win 1.4).

**Why it works.** Most of the time the page is the product. Controls appear when the pointer
comes close, and one toggle with a stable position brings everything back.

**Fit for Lotus: strong.**

- The Preview and the Code-pane browser are narrow and sit beside other work, so every row of
  chrome costs space.
- **Adopt**
  - A compact state where the bar collapses to a thin strip showing the host and a status dot.
    Back, forward, reload, the picker and the eye button appear on hover or focus.
  - Keyboard focus (⌘L) always reveals the bar.
  - Keep one control fixed and always visible, so the user can get the bar back. Dia's 1.59 fix
    shows why this matters.
- **Caveat.** The agent consent state (the eye button) must stay visible whenever an agent is
  allowed to act. Hiding a security-relevant indicator on hover would be wrong. Show it as a small
  persistent badge, even in the compact state.

### 4. Page-aware AI: the current page is the default context, everything else is an @-mention

**What Dia does**

- Chat "grasps the context of your current page" without being asked ([TidBITS][tidbits]).
- Dia's download page says you can ask about "the page you're on, your other tabs, your selected
  text" and your history, and @-mention several tabs to compare them
  ([diabrowser.com][thanks]).
- At launch, selected text could be rewritten and put back on the page with *Insert*
  ([TidBITS][tidbits]).
- Context reading has improved over time:
  - Reading through iframes and shadow DOM on complex web apps (mac 1.22).
  - Reading the page "right away" when asked about it or when a tab is @-mentioned, "so answers
    start sooner" (mac 1.53, Oct 2026).
  - Bylines showing when Chat reads, opens or closes tabs (1.6.0, Nov 2025).
  - Step details while Chat reads attachments and sites (0.43).

**Why it works.** There is no copy-paste and no explicit attach step for the common case. Extra
context is added with the same @-mention everywhere (tabs, history, connected tools). Visible
bylines make it clear what the AI actually looked at, which builds trust.

**Fit for Lotus: strongest fit.**

- Lotus already has the hard part: element picking with ⌘⇧C sends an image to the Chat.
- **Adopt**
  - In a Chat that has a Preview, treat the Preview's current URL and title as implicit context,
    shown as a removable chip in the composer. Read the page content only when the user or agent
    asks. That matches Dia's "reads it right away when you ask" and keeps tokens and privacy under
    control.
  - Text selection is a hand-off. With text selected in the browser, a shortcut or a small floating
    "Ask" button sends the quote plus URL to the Chat.
  - The picked element sends structured context with its image: selector, outer HTML excerpt,
    computed box. A developer's "selection" is a DOM node, not a paragraph.
  - An `@browser` / `@preview` mention in the Chat composer, mirroring @-tab mentions.
  - A byline in the transcript whenever an agent reads, navigates or clicks in the browser.
    Lotus's browser MCP tools already make this possible; showing it matches Dia's bylines and
    complements the eye button.

### 5. Chat sits beside the page, with peek previews of links

**What Dia does**

- Chat opens from a button in the top-right of every tab ([thanks][thanks]). Cheat sheets list
  ⌘E. It runs as a side-by-side sidebar ([Thurrott][thurrott-vision]).
- Links in Chat open in a quick *Peek* preview without leaving the current tab (mac 1.59,
  2026-11-30).
- Chat messages can be queued, reordered, edited and steered without interrupting work in flight
  (win 1.4 / mac Oct 2026).

**Why it works.** The conversation and the page stay on screen together, and following a cited
link does not make you lose your place.

**Fit for Lotus: strong.** Lotus has had the same layout since the start (Chat plus Preview).

- **Adopt.** Links an agent prints in the Chat should open in the Preview beside it, not in an
  external browser. This matches an existing Lotus decision that all links open in the Lotus
  Browser.
- Message queuing and steering apply to Lotus Chat in general, not to the browser.

### 6. Keyboard: a few memorable chords, remappable, conflict-checked

**What Dia does**

- ⌘L opens the command bar.
- ⌘S toggles Focus Mode.
- ⌘1–9 select pinned tabs.
- ⌘⇧D pins a tab.
- ⌃Tab switches to the most recent tab ([TidBITS][tidbits]).
- ⌥-click and ⌥↩ open a split.
- F12 opens DevTools, and function keys can be bound (mac 1.15, Jan 2026). There are also
  shortcuts for the JS Console and Inspect Element (mac 1.51, Oct 2026).
- Shortcuts can be remapped (1.3.1). Custom shortcuts warn about conflicts and are saved (win 1.7).

**Why it works.** Standard browser chords keep working, so muscle memory carries over. New chords
are few, and conflicts are caught when the user binds a shortcut, not discovered later.

**Fit for Lotus: strong, within the existing hotkey rules.**

- **Adopt.** When a browser pane has focus:
  - ⌘L focuses the address bar.
  - ⌘R reloads.
  - ⌘[ and ⌘] go back and forward.
  - F12 / ⌥⌘I opens the Web Inspector, if the WKWebView inspector is enabled in that build.
  - Keep ⌘⇧C for the picker.
- Every chord goes through `focusedSurfaceOwnsChord` and the registry, so terminals keep their
  keys. Show conflicts in Settings, the way Dia does.

### 7. Onboarding: no tour, just suggestions that fade

**What Dia does**

- Three steps: create an account, optionally import from your old browser, then "hit Chat in the
  upper right corner of any tab" ([thanks][thanks]).
- Command bar suggestions appear in the first week (mac 1.20).
- App suggestions and automatic tool tours appear when you connect a tool (win 1.6).

**Why it works.** Teaching happens at the moment the user needs it, inside the surface being used,
and it disappears once the user has learned it.

**Fit for Lotus: adopt lightly.**

- The first time a Preview opens, show a one-line hint in the empty bar: "Type a URL or :port ·
  ⌘⇧C pick an element · ⌥↩ ask Chat".
- Remove the hint after a few uses. Do not add a modal tour.

### 8. Developer workflows

**What Dia does.** Dia is aimed at knowledge work, not development. Its developer support amounts
to the DevTools shortcuts above and "Live Work", which surfaces places such as GitHub in the tab
bar ([home][home]). The launch post mentioned built-in coding Skills (saved prompts called with
`/name`, [Thurrott][thurrott-vision]; [TidBITS][tidbits]).

**Fit for Lotus.** Dia has no developer-specific browser patterns for us to copy. Lotus's edge is
here:

- Element picking.
- Console and network logs readable by agents.
- Agent consent.

Skills already exist in Lotus through the agents' own slash commands, so the browser does not
need a second skill system.

## Recommendation summary

| # | Pattern | Verdict |
|---|---|---|
| 1 | Pinned "home URL" plus return-to-home chord | Adopt |
| 1 | Open link beside (second pane) instead of tabs | Adopt; tabs deferred |
| 2 | Address bar accepts URL / :port / search; modifier+Enter sends to Chat with page context | Adopt (deterministic routing, no silent AI guess) |
| 3 | Compact chrome, controls on hover, one fixed reveal control | Adopt; consent badge always visible |
| 4 | Current page as implicit removable context; selection/element hand-off; @preview mention; read bylines | Adopt (highest value) |
| 5 | Chat links open in the adjacent Preview (peek) | Adopt |
| 6 | Standard browser chords inside the pane, conflict-checked | Adopt, through existing hotkey rules |
| 7 | Contextual first-use hint, no tour | Adopt lightly |
| – | Tab groups, nested groups, sidebar tabs, Spaces/Profiles | Do not adopt now |
| – | ML intent routing in the address bar | Do not adopt |

## Open questions

- Does page content enter the Chat automatically or only on request? Dia reads when asked. We
  recommend the same, but the consent model (the eye button) needs to define whether "the user
  asked" also counts as permission for the agent.
- Is the WKWebView Web Inspector available in release builds, or only in dev? This decides
  whether F12 is offered at all.

[cl]: https://www.diabrowser.com/changelog
[up]: https://www.diabrowser.com/updates
[home]: https://www.diabrowser.com/
[thanks]: https://www.diabrowser.com/download/thanks
[letter]: https://browsercompany.substack.com/p/letter-to-arc-members-2025
[thurrott-vision]: https://www.thurrott.com/cloud/web-browsers/322287/the-browser-company-explains-its-vision-for-dia
[tidbits]: https://tidbits.com/2025/06/20/dia-browser-debuts-with-contextual-ai-chat-but-arc-users-feel-left-behind/
[tc-arc]: https://techcrunch.com/2025/11/03/dias-ai-browser-starts-adding-arcs-greatest-hits-to-its-feature-set
[atl]: https://investors.atlassian.com/news/news-details/2025/Atlassian-Completes-Acquisition-of-The-Browser-Company-of-New-York/default.aspx
