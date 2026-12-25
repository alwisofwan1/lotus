# 0075 — One Lotus Browser in Chat, Code and Canvas

- **Status:** Accepted (2026-12-25)
- **Deciders:** maintainer
- **Supersedes:** ADR-0012 (Canvas Browser Node), ADR-0013 (Canvas annotation)
- **Related:** ADR-0071 (one browser lifecycle), ADR-0073 (agent hands in the page)

Lotus had three browsers that looked alike: beside a Chat, in a Code pane and on a Canvas. Each fix and
each new tool was made up to three times, and the Canvas one was always behind.

**Decision.** There is one browser. `src/modules/browser` draws it and `src-tauri/src/browser_*` runs it.
A place hosts it and adds only what is its own.

- **A page is known by its place, not by its name.** `PageId { place, id, agent }` says whose it is: the chat,
  the Code pane or the Canvas terminal. Rust and TypeScript use the same slots.
- **A place gives a room, the browser does the rest.** A Canvas moves and scales, so it hands over a
  `PageRoom` (`native/page-room.ts`): the scale, the part of the window a page may cover, and when to look
  again. Chat and Code give none. The page's zoom is multiplied by the board's scale, so a page keeps its
  layout when the board is zoomed out. It shrinks with the board and is not replaced by an icon.
- **The agent on a Canvas is free.** It is never asked before it opens a site, reads or acts, because a Canvas
  has logins of its own (`Jar::Agent`), apart from the person's. For the same reason a page never moves
  between a Canvas and Chat or Code. The human can still pause the agent or take over.
  Settings › Browser ("off", "read only") does not reach a Canvas. Password, payment and file steps do ask there,
  as everywhere. Other steps do not, also in an account the human signed in to on a Canvas.
- **One browser per terminal stays** (from ADR-0012). It goes by the terminal's id, so the agent finds it.
- **Notes replace the annotation screenshot.** Design Mode notes wait in a row under the bar, and Send gives
  the agent in the terminal all of them in one message. The old annotation event, its file and its tool are gone.
- **One set of agent tools.** `lotus_browser_*` are the same everywhere and go to `/v1/browser/*` with who is
  calling. The `/api/browser/*` routes stay for the `lotus-browser` CLI in a Canvas terminal.
- **Leaving a board hides its browsers.** They end when the node or its project is closed. Hidden pages count
  toward the budget of loaded pages and are loaded again when they come back.

**Consequences.** A change to the browser reaches all three places, so it has to be tried in all three. An
ESLint rule keeps `modules/browser` from importing any of its places.

**Considered.** Sharing only the look: the behaviour would drift again, which was the problem. The person's
logins on a Canvas: agents work there unwatched, so they would have to be asked about each site.
