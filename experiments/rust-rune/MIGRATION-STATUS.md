# Rune on the real daemon: migration status

What `--features live` does against Milagre's daemon compared with the Electron desktop app, as of the commits
that wired the live writes, reads and pushes. "Wired" means the live source sends main's method with main's
arguments and a test against the fake transport (`src/live/tests/fake.rs`) checks it. Nothing here was tried
against the running Milagre.

## DataSource methods

Every `DataSource` method has a live implementation; none answers "can't" any more.

| Method | Live | Notes |
| --- | --- | --- |
| `computers`, `recent_projects`, `current_project`, `read_project`, `read_state`, `chat_runs`, `chat_messages` | Store | Folded from `runtime:snapshot`, `project:state`, `agent:event` and the refresh. |
| `open_project` | Wired | `project:open [folder, { takeNotice: true }]` on `WRITES`, then the recent list refreshes. Add Project and onboarding stay open until the host answers and show its refusal. |
| `new_project` | Wired | `onboarding:clone [url, parent]` / `onboarding:create [name]`; Add Project and onboarding wait for it ("Cloning…"). |
| `send_message`, `start_chat`, `interrupt`, `send_queued_now`, `remove_queued`, `write(Composer)` | Wired | `chat:send` (steer and queue), `link:send` for a Link Chat, `worktree:create` then `chat:send` for a new Worktree, `agent:interrupt`, `chat:queue-send`, `chat:queue-remove`. A refused send puts the text back with the host's reason, as main does; a Chat started from the composer opens once the host names it. Pasted pictures, and every attachment of a paired computer's Chat, go up first through `attachment:upload` (512 KiB chunks). |
| `write(Chat)` | Wired | `agent:respond-permission`, `agent:answer-question`, `subagent:stop`, advisors, `checkpoint:preview` then `checkpoint:restore`. |
| `write(Host)` | Wired | Sidebar writes, archive with undo, Link writes, `chat:git-note`, `scope:retry-save`. Pins, hidden computers, row fields, Subchat and Done folds and closed scopes stay on this device, in `device.json` in the app's folder (`sidebar_prefs`). While the host is away, this computer's Projects can't retry a save, as main's are offline then. |
| `write(Pr)`, `write(Repo)` | Wired | `pr:*` writes (`pr:set-labels`, `pr:reply` with `number`), `git:commit`, `git:push`, `git:open-pr`. |
| `pull_requests` | Wired | `pull-requests:snapshot`, held in the store and read again on `pull-requests:changed`. |
| `review_threads` | Wired | Counted from `pr:detail` as main's `openThreads` does (threads not resolved with a comment that isn't pending). |
| `pr_detail`, `pr_diff_file`, `pr_labels`, `pr_reviewer_candidates` | Wired | `pr:detail`, `pr:diff-file`, `pr:labels`, `pr:reviewer-candidates`. |
| `diff_files`, `diff_file`, `history`, `repo_changes`, `repo_generate` | Wired | `git:diff-files`, `git:diff-file` (with `untracked`), `git:history`, `git:changes`, `git:generate`. `git:generate` gets no Chat context (Rune has none to give). |
| `checkpoints` | Wired | `checkpoint:list [{ chatId }]`, filtered as `undoableTasks`. |
| `project_files`, `skills` | Wired | `project:files [root, ""]`, `skills:list [scope]`, held for 60 s; the composer reads them again when its menu opens empty. |
| `cached_usage` | Wired | This computer from the store (`usage:changed`); a paired computer's `usage:cached` held and read again on its `usage:changed`. |
| `models` | Wired | This computer's `agent:models` from the refresh; a paired computer's held for 60 s. |
| `read_settings`, `save_settings` | Wired | Daemon-kept settings read in the background at start and again after their pushes; the rest in `settings.json`. |
| `settings_call`, `simulator_call`, keybindings, terminals | Wired | Through the daemon's lanes. |
| `routines`, `routine_call` | Wired | Reads on their own `routines` connection when polled; changes start at once on `WRITES`. The window never waits: answers land through the Settings call slots. |
| `draft`, `save_draft` | Device file | Kept in `device.json` across launches. Main keeps drafts for the window's life only, so Rune keeps more than main here. |
| `searches_messages`, `search_messages` | Wired | `chats:search [query, { scope?, archived, limit: 100 }]` on the open Project's computer, on its own `search` connection, 120 ms after the query and filters settle; the Projects it couldn't read list under the hits. The palette asks the same when no command matches a query of two letters or more, and lists the hits under the commands. The fixture searches the messages it holds. |
| `browser_proxy` | Wired | `computers:browser-proxy [computerId]` → `{ port }`, filling `BrowserState.proxies` for remote Chats' pages. |
| `topic`, `last_push`, `panel_asks`, `disconnected`, `wakes_window` | Wired | Push versions and each channel's last payload, the host's Browser panel asks, the reconnecting notice, the store's waker. |

## Pages and palette actions

These go through `settings_call`, which sends main's method and arguments to the named computer on the `SETTINGS`
lane; the fixture's settings host answers the same methods with made-up data, and the unit tests check the
arguments each sends.

| What | Methods |
| --- | --- |
| Pull requests page (sidebar footer, ⌘⇧P, palette) | `pull-requests:list [{ state, force? }]` on every computer that is on, at open, every minute while it shows and when the State filter changes; `pull-requests:checks [{ repo, number }]` for a row's checks; `pr-reviews:settings:read` decides whether Review for me asks for a report; Review for me is `orchestrator:send`. While the review agent is on, `pr-reviews:counts` on each computer counts open findings on the rows, and the panel reads the latest review's report (`pr-reviews:read`) with Fix in Chat (`pr-reviews:fix`), Dismiss and Restore finding (`pr-reviews:set-status`). A paired computer that comes back online has its list read again. Authors, reviewers and commenters show their GitHub avatar (`github.com/<login>.png?size=40`, six fetches at a time off the window's thread, cached for a day under Rune's state folder; the fixture draws identicons), with the initials until it lands. The row's panel is the Changes panel's PR pane. Escape closes the panel, then clears the search, then leaves, as main's capture-phase pane handler and `leavesOnEscape` do. |
| Settings › Accounts (one list, detail view, ⌘F) | `accounts:list [false]` then `["terminal"]` at open and again when the window regains focus, `accounts:rename [provider, id, label]`, `accounts:scopes` and `accounts:assign` for the Projects row, `limits:*` for Usage limits (with the ban-risk dialog), `usage:accounts:cached` and `usage:accounts:read`, `agent:cli-status`. Accounts that are neither installed nor signed in stay out of the list; Add account is a row in it. |
| Angelo page (palette and a Link's palette, `orchestrator.open` when Angelo is on) | `orchestrator:read` at start and on `orchestrator:changed`, `orchestrator:send` from its composer. Escape doesn't leave it, as in main. From a Link, the Link closes on the Project loaded behind it, else on the newest Project, as `openOrchestratorFromLink` does. The task side panel lists the snapshot's tasks by column; its toggle, width and folded sections persist under main's keys, and the header's controls span its width. |
| `worktree.new` | The New worktree box sends a Worktree `start_chat` (`worktree:create` then `chat:send` live), with up to ten pasted or dropped pictures; Enter opens the Chat, the stay chord keeps the box for another. |
| GitHub issue, Link / Unlink Linear issue | `github:issues [{ projectPath, query, fresh }]`, `linear:issues [{ query, fresh }]`, `worktree:link-issue [{ projectPath, worktreeId, key, workspace? }]`, `worktree:unlink-issue [{ projectPath, worktreeId }]`. A query asks 250 ms after the last key (an empty one at once); Linear's workspaces show as tabs (`linear:issues` answers them, the pick is kept in `linear.json`). A GitHub issue starts the New Chat with main's first message, in a new Worktree named after it, carrying `githubIssue { repo, number, note? }`. |
| Validation, Triage | `validation:run [{ chatId }]`; `triage:prepare [build]`, then the New Chat tray with its prompt typed. |
| Report a bug, Side question, Subchat, Advisor, Routines, Pull requests, Design library | Composer text (`REPORT_BUG_PROMPT`, `/btw `), the Agents pill's start form, and the existing pages. `/btw` asks `chat:btw` and the answer shows over the composer (`chat:btw-read` when a Chat opens, `chat:btw-event` pushes, Stop as `chat:btw-stop`, Bring back as a quote). `link.add` and `link.edit` stay unported. |

## Browser panel

| What | Live |
| --- | --- |
| `browser:panel-pages` | Sent from the CEF host's publication (deduped, as main's 250 ms publisher), local Chats' pages only. |
| `computers:browser-pages` | Sent with the same publication for other computers' Chats (`chatKey`); failures ignored as main does. |
| Republish on reconnect | The last publication goes out again after the driver resyncs. |
| `computers:browser-proxy` | Read per paired computer with pages in the panel; Try again asks again after a refusal. |
| `browser:list [{ chatId }]` | On the open Chat's computer when the Chat opens, when its turn ends, and every 15 s while its panel is open, pages stream in or a browser is being attached. A local Chat's own panel pages are left out. |
| `browser:attach`, `browser:detach` | Attach and Detach; the answer is the new list, and Attach opens the attached browser's first page. |
| `agent:ports` | Read at start, then each push's snapshot: this computer's Chats' servers on a blank tab. |
| `browser-comments:add [{ chatId, comments }]`, `browser-comments:list [{ chatId }]` | Page comments (#1473): Send keeps the drafts on the host and sends one message with each page's screenshot; the list is read when the panel opens and when a turn ends. `browser-comments:send-from-page` is the phone's and isn't used. |
| `simulator:frame` (image) | A simulator comment on a video stream asks for one still picture to cut its capture from. |
| `browser-panel:open`, `browser-panel:close-page`, `browser-panel:close-chat-pages` | An agent opens a web page in a Chat's panel (marked as the agent's), closes the page it was offered (matched through the CEF host's DevTools page id), or all of a Chat's. A paired computer's closes arrive in `computers:event`. |

## Daemon pushes main follows

| Event | Rune |
| --- | --- |
| `runtime:snapshot`, `project:state`, `agent:event` | Folded by the store. |
| `usage:changed` | `usage:cached` again. |
| `computers:changed` | Full refresh (computers, their Projects, states, runs). |
| `computers:event` | A paired computer's `project:state`, `agent:event`, `pull-requests:changed` and `usage:changed` read again; any other channel moves that channel's topic. |
| `pull-requests:changed` | That Project's `pull-requests:snapshot` again. |
| `routines:changed` | The Routines page reloads while open. |
| `design-library:changed` | The Designs page reloads while open. |
| `context:settings`, `done:settings`, `app-update:auto` | Host settings read again, Settings applies them. |
| `accounts:changed` | Settings › Accounts reads again while open. |
| `keybindings:changed` | Rules and the window's keymap read again (not mid-recording). |
| `runtime:connection` | Rune's own connection: a "Reconnecting to your computer" card while the driver is away. Main's `hostOutdated` (Restart host) has no Rune equivalent. |
| `terminal:changed` | The Terminals panel lists the known Chats' terminals again. |
| `link:state` | The open Link is read again; the composer keeps what was typed. |
| `linked:changed`, `canvas:links-changed` | Linked work and the canvas snapshot again while the canvas is open. |
| `token-usage:changed`, `secrets:changed`, `connectors:changed`, `linear:status-changed`, `linear:enabled-changed`, `mcp:changed`, `local-mcp:changed`, `babysit:settings`, `phone:status`, `simlock:settings`, `computer-use:settings`, `orchestrator:changed` | The Settings page showing reads that part again, keeping fields being typed in; a page not showing reads everything when it opens. |
| `agent:cli-progress` | The installing CLI's download; without a provider, `agent:provider-updates` again. The list is also read at start and every 30 min while nothing installs. |
| `agent:ports`, `browser-panel:*` | See Browser panel. |
| `chat:btw-event` | The open Chat's side question. Kept per Chat as `chat:btw-event\|<chatId>`, here and from paired computers, so another Chat's push never hides it. |
| `worktree:renamed`, `designs:enabled-changed`, `linked:remote-enabled-changed`, `main-sync:status` | The topic moves and the window wakes; Rune has no view that shows them (Designs is always on). |
| `pr-reviews:changed`, and a paired computer's through `computers:event` | The Pull requests page reads `pr-reviews:counts` again on every computer, and the open report with `pr-reviews:read`. |
| `notification:*`, `devices:pending`, `computers:pending`, `deep-link:open-chat`, `browser-panel:save-login` and the password capture, `app:dictation-model`, `floating-inbox:*`, `update:state`, `app:shortcut` | Main-process events: Electron's own windows, notifications, login capture and updater. Rune has no counterpart. |

## Still missing

- Not ported from main yet (Rune's sync of computers): the Fleet pages and flag (pairing once across computers, share-every-Project default, live map, join requests, phones waiting for approval); managing Milagre and CLI updates across computers (`ComputerUpdatesButton`, `use-computer-updates`; this computer's own Electron update stays unavailable in Rune); the sidebar's single title-first List (#1479, Classic rows still exist), the right-click layout and order menu, Free order by drag, Subchats following Snooze and Done, the collapsed rail's folded sub-Chats, the right-click plan usage and the PR status in the state badge. The settings index follows main only for the Accounts rows; the Chat list rows still read One list and Title first until Classic goes.
- Browser page comments (`panel/browser/comments`): the picker, the box drawing, the pins and the comment card run as scripts inside the page, since a native page covers whatever Rune draws. Missing next to main: a pin can't be pressed while the picker covers the page; Comment options open on right-click only (no hold); no image attachments or replies in the card; the card ignores a custom `chat.sendStay` key (⌘/Ctrl+Enter sends, Enter keeps); the sent list isn't re-read when a step completes; a sent message shows as plain text, not as main's comments card. In-page behaviour can't be tested without a real page and was checked only as script text and message flow.
- Designs and Artifact comments still send each comment at once; main (#1473) now keeps them as drafts and sends them together with one Send button.
- Simulator comments (`panel/simulator/comments`): drafts are drawn by Rune over the screen, with the capture cut from the frame; a sent message shows as plain text, not as main's simulator comments card, and a capture of an H.264 stream needs a host that also offers still images.
- The Duo's folding preview next to the hinge slider isn't drawn (decorative); the pose buttons are labelled text.
- Pages: mouse back and forward buttons and two-finger swipes go through history; macOS window-level `swipe` events (Logi Options+, a three-finger trackpad swipe) don't reach Rune, and ⌘W closes the front Browser page, else the window as before (main does nothing then).

- Decorative motion is dropped on purpose, for speed: panels, Chat switches, arriving rows, folds, the sidebar, menus, dialogs, sheets, toasts, the update card, hover and press highlights, the splash, the Dawn intro (drawn where it comes to rest) and the flight to Angelo all land in the frame that asks for them. Only what shows work in progress still moves: spinners and spinner rings, the tool-title shimmer, the running logo, download rings, the dictation meter, caret blink, turn clocks and the splash's star while it waits. Settings › Appearance › Animations still paces those. The window draws the splash at once and the workspace once the snapshot and this computer's recent Projects are in (about 130 ms against a throwaway daemon, from about 310 ms of blocking before the window opened); usage, models and paired computers land after.
- Transcript Markdown uses main's diff and INI fence colours. Chat-to-edge mode applies a static 24-point linear mask to the transcript viewport. Four Markdown layout details still need rune-kit APIs: configurable nested list margins (0.2em), an ordered list gutter based on its final marker's digit count (1.35em plus 1ch per extra digit), a checkbox-to-text gap independent of the list gutter (13-point box plus 0.45em and the following space), and a square table frame that retains the outer border.
- The Browser panel doesn't list paired computers' servers (`agent:ports` from `computers:event`), as main's start page doesn't list them either.
- Opening the Browser panel before its Chat's list has landed gives a blank tab; main waits for the list and opens its first streamed page. Once the list is in, Rune opens that page too.
- Login capture, saved logins and session import in the Browser panel (`browser-panel:save-login`, `import-*`): Electron main process only.
- Pull requests: the review findings sit under the review agent's line at the top of the PR panel rather than among the PR's properties. A GitHub avatar that fails to load keeps its initials until the window restarts; main tries again each time the row mounts.
- Workspace tabs (always on) draw the strip, the New tab, hover cards, tab menus, the close dialogs and Browser and Paradise tabs, with ⌘1–⌘9, closing back to the left tab, dragging and main's saved sets. Paradise can fill the workspace or show beside the Chat; the Terminal is never a tab, its drawer always sits below the tabs and the Chat (main #1632). The New tab starts a Chat in the current Worktree, and undoing Done from a tab shows “Back in its tab”. The sidebar folds each Worktree’s Chats into one row with their combined marks, the overflowing strip has edge fades, sideways wheel scrolling and drag auto-scroll, and Link workspaces have their own tab sets. Still missing: the standalone HTML Artifact page has no Rune view.
- Angelo: the page has the Chat / Board / Routines tabs, Open Angelo's Chat, the board, the task side panel with main's PR states, marks, autopilot and Done countdown, the task pane, the answer queue above the box, the sidebar's Angelo row (waiting panel, Rename, rail tile) and the `orchestrator.open` quick box. The thread has expandable briefs, reply cards and sources, task state rows, and single and bulk Start and PR actions. The composer sends message replies and pasted, dropped or attached images. The first-run tour includes memory consent and review. The Started toast offers Undo and Open. Ideas show in the conversation with Do it / Not now, a more menu and Undo (`orchestrator:idea:resolve`). Start cards fold a Done-when list with add and remove (`orchestrator:task:checks`). Angelo's own question shows in the conversation with options and Other, a hidden question leaves a Show line, and the thinking line has Stop. Settings › Angelo is a page of sub-pages with Ideas and Suggest separate work. The separate-task suggestion tray (#1536) sits over a Chat's prompt for this computer's Chats (Not now Esc, Accept ⌘Enter, brief on a click, Undo and Open once accepted, gone after three seconds); another computer's Chats and the review view's hide rule aren't followed, and the mascot's avatar is drawn as its colour. Not ported: Today and the daily scout, the compact task routing row, a design pick's options, video attachments in Angelo's composer (#1543, #1545; not started), the centred pill layout and Terminal in task Chats. Voice is not ported: it runs on the web audio stack (Silero VAD, Whisper, Kokoro TTS, an AudioWorklet). The mascot doesn't follow the pointer or change mood: main draws it with the open-bot-avatar library.
- The issue pickers' Linear workspace tabs don't wrap onto a second line, and a refresh's `fresh` read isn't kept for the queries after it. The sidebar's Plan usage button opens Settings › Usage instead of main's hover popover.
- Documents on a Chat (#1463): the Documents pill (hidden with none), its list with note editing, attach, remove and the 20-Document limit, the pasted-Notion-link offer, the "Attach Document" palette action and the transcript divider follow main (`chat-documents:*`). Documents on a Named Link (#1476) are missing: Rune has no Link dialog yet. The offer card gives up width before the other pills, and closing an empty list gives the prompt focus back.
- Babysit tray above the composer (#1573): only the pure logic (`logic/angelo_babysit`) is ported; the tray, `babysit:status` and `babysit:act` aren't wired.
- Model picker (#1561, #1643): not ported. `/btw` Stop now sends the answer's `requestId` (#1565, #1567). Ported from main's fixes: pending question choices kept across Chat switches (#1628; tab and picks, 32 kept, not typed text), `expectedTaskId` on sends to a task's Chat and `chat:task-target` before its attachments upload (#1585, #1590), a long answer kept above a short sign-off and the live thought line, shown only with Always expand reasoning (#1432, #1731), only the limit card on a usage limit with the provider's notice as its detail (#1506). Dispatched agents in transcript order (#1468): the placement rule is in `transcript/dispatch`, tested; main only has the rule in `packages/shared` and no view draws it, so Rune draws nothing either. Remote computers' tasks aren't checked for `expectedTaskId` beyond the host's own refusal. The ledge for pickers and the queue (#1421) was already in.

## Layout sync with main (since 7be6999e1)

- Applied: first Chat row inset when Angelo's row is off (#SidebarNav), row second line clipped before the PR chip, New Chat ledge padding and suggestions floating over the ledge (#1452, #1445), finished activity row hugs its content (#1507), typed computer mention chips once text follows (#1456), Terminal drawer below the tabs (#1632), animated orange spinner for running PR checks (#1690). New scenes: `sidebar-long-lines`, `sidebar-no-angelo`, `composer-new-chat-menu`, `link-new-chat`.
- Missing: provider sign-in card above the composer (#1441), a Link's own new Chat heading and tray (#1492), outside-click dismiss of the centred suggestions menu, Snooze (#1694). Not assessed: #1458, #1637, #1619, #1642.
