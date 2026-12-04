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
| `send_message`, `start_chat`, `interrupt`, `send_queued_now`, `remove_queued`, `write(Composer)` | Wired | `chat:send` (steer and queue), `link:send` for a Link Chat, `worktree:create` then `chat:send` for a new Worktree, `agent:interrupt`, `chat:queue-send`, `chat:queue-remove`. |
| `write(Chat)` | Wired | `agent:respond-permission`, `agent:answer-question`, `subagent:stop`, `chat:btw`, advisors, `checkpoint:preview` then `checkpoint:restore`. |
| `write(Host)` | Wired | Sidebar writes, archive with undo, Link writes, `chat:git-note`, `scope:retry-save`. Pins, hidden computers, row fields and family folds stay on this device, in memory only. |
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
| `settings_call`, `simulator_call`, `routine_call`, keybindings, terminals | Wired | Through the daemon's lanes. `routine_call` still blocks on `Live::command`. |
| `draft`, `save_draft` | Memory | Drafts are kept for the window's life only; main keeps them on disk. |
| `searches_messages`, `search_messages` | Wired | `chats:search [query, { scope?, archived, limit: 100 }]` on the open Project's computer, on its own `search` connection, 120 ms after the query and filters settle; the Projects it couldn't read list under the hits. The fixture searches the messages it holds. |
| `browser_proxy` | Wired | `computers:browser-proxy [computerId]` → `{ port }`, filling `BrowserState.proxies` for remote Chats' pages. |
| `topic`, `disconnected`, `wakes_window` | Wired | Push versions, the reconnecting notice, the store's waker. |

## Browser panel

| What | Live |
| --- | --- |
| `browser:panel-pages` | Sent from the CEF host's publication (deduped, as main's 250 ms publisher), local Chats' pages only. |
| `computers:browser-pages` | Sent with the same publication for other computers' Chats (`chatKey`); failures ignored as main does. |
| Republish on reconnect | The last publication goes out again after the driver resyncs. |
| `computers:browser-proxy` | Read per paired computer with pages in the panel; Try again asks again after a refusal. |
| Agent browsers, attached browsers, streamed targets (`BrowserState.feeds`) | Not wired: no live source yet, the panel shows only its own tabs. |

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
| `context:settings`, `done:settings`, `device-notes:changed`, `app-update:auto` | Host settings read again, Settings applies them. |
| `accounts:changed` | Settings › Accounts reads again while open. |
| `keybindings:changed` | Rules and the window's keymap read again (not mid-recording). |
| `runtime:connection` | Rune's own connection: a "Reconnecting to your computer" card while the driver is away. Main's `hostOutdated` (Restart host) has no Rune equivalent. |
| `agent:ports`, `terminal:changed`, `link:state`, `linked:changed`, `canvas:links-changed`, `worktree:renamed`, `token-usage:changed`, `orchestrator:changed`, `pr-reviews:changed`, `connectors:changed`, `mcp:changed`, `local-mcp:changed`, `secrets:changed`, `linear:*`, `babysit:settings`, `simlock:settings`, `computer-use:settings`, `designs:enabled-changed`, `phone:status`, `main-sync:status`, `chat:btw-event` | The topic moves and the window wakes; no page reads them again yet. |
| `agent:cli-progress`, `agent:provider-updates` | Not followed: the provider update notices are never filled in live mode. |
| `notification:*`, `devices:pending`, `computers:pending`, `deep-link:open-chat`, `browser-panel:*` (open URL, close pages, save login), `app:dictation-model`, `floating-inbox:*`, `update:state`, `app:shortcut` | Main-process events with no Rune counterpart yet (an agent can't open a URL in Rune's panel). |

## Still missing

- The messages under the commands when no command matches still come from the Chats the window holds; main asks the host with `chat:search`.
- Provider CLI updates and their progress (`agent:provider-updates`, `agent:update-cli`, `agent:cli-progress`).
- Onboarding's Install / Sign in buttons point to Settings › Accounts instead of signing in.
- Composer send errors are dropped (the composer polls once); attachments of remote Chats aren't uploaded, and pasted images without a file path aren't sent.
- A new Chat started from the composer isn't opened when the host answers.
- Drafts and device-local sidebar prefs aren't persisted.
- `routine_call` blocks the window on `Live::command`.
- Local scopes stay writable while disconnected; main makes them read-only.
- The first frame still waits for the snapshot and this computer's recent Projects, usage and models; paired computers land after it.
