# Host

The daemon owns every Project's state and every process Milagre starts: agents, Terminals, Git, and which browsers a Chat may use.

## One writer per Project

`@milagre/core` runs in a persistent Node daemon, and that runtime is the only writer of its data directory and of every Project it opens. Desktop and phones are clients. Electron keeps native OS actions (windows, dialogs, notifications, updates) and the renderer only displays state.

The reason is Delegation: a Delegation can start or steer a turn in a Chat whose Project isn't open on any screen. So the host, not a window, owns agent sessions and writes transcripts. Switching the viewed Project never stops a turn.

Rejected: keeping the renderer as the writer and opening several Projects at once. A Delegation would still fail whenever its target Project wasn't loaded in a window.

### Locks

- Each runtime takes an atomic directory lock on its data directory and on each Project it opens. Real paths decide ownership, so a symlink can't bypass it, and the lock lives in the common Git directory so linked checkouts are covered too.
- Worktree mutations take ownership before running git. Changing a Project’s Account also needs ownership when pending Chat continuations must be canceled. The host saves the Account choice and the affected continuation IDs in the same account-file write. If saving the Chat state fails or the process stops, the host retries cleanup independently for each Project or Link while other Chats can resume. While cleanup is pending, `accounts/accounts.json` uses a `pendingChatCancellations` wrapper that older hosts reject at startup. Before rolling back, run the updated host with the affected storage writable and verify the wrapper is gone. The host restores the older file format after the last Chat save succeeds. An assignment with no affected Chat skips the Project save.
- A lock survives an unclean exit. Recovery is explicit and checks that the recorded owner has exited (PID plus process start time on Windows); the host never guesses whether another process is alive and never steals a lock. There is no live state transfer between hosts.
- Releases older than the daemon don't honor these locks. Close a Project there before the daemon opens it.

### Connections

- Unix uses a private socket guarded by directory permissions; any client running as the same OS user may connect. Windows uses a named pipe whose first frame runs mutual HMAC authentication with fresh nonces, so the profile token is never sent to a pipe another process could have created. A pipe name is an endpoint, never a path to delete or chmod.
- Each connection has its own viewed Project, Chat and focus. One client can't change another's selection.
- On reconnect a client takes a snapshot with an event watermark and applies only later events. A client never replays a command whose acknowledgement it lost. The one exception is the [device outbox](computers.md#offline-outbox), which reads a durable send receipt first and resends with the same ids.
- Remote transport and managed startup are layered on this owner; they can't create a second writer.

### Startup and shutdown

Desktop attaches to a host advertising `desktop-v1`, or starts the bundled daemon detached, run by the packaged Electron binary in Node mode.

Both read the login shell's environment at start, because an app opened from Finder gets only launchd's `PATH`. Only the host also asks `npm prefix -g` for npm's global folder: it runs the agent CLIs npm installs there, while the desktop's main process only looks for editors, and npm's start costs it about 0.15 s of CPU on every launch.

- Desktop quit flushes accepted changes and disconnects. The host and its agents keep running. A failed flush keeps the window open for retry.
- An explicit daemon stop is the full shutdown: refuse new commands, wait for accepted ones and background work, save resumable turns, stop agent and setup processes (the whole descendant tree on Windows), drain writes, release locks.
- Installing an update saves and stops the host before replacing its code. A normal quit never installs an update under a running host.

## Terminals

A Terminal's shell runs under the daemon's PTY, so it survives desktop quit and a paired phone can view and type in it. Terminals end when their shell exits, their Chat is archived or deleted, or the daemon stops. Nothing restores them after a restart.

- Output is kept only in the daemon's memory, a bounded tail per Terminal for viewers that reopen it. It is never written to disk: passwords and tokens pass through terminals.
- There is no control lease. Every viewer can type at once, like a shared tmux session, and the PTY takes the size of the viewer that typed or focused last. The common case is moving from computer to phone mid-command, and a shell has no held keys a lease would need to release.

Rejected: running the shell in the Electron main process (dies on quit, unreachable from the phone); persisting scrollback (secrets); reusing the Browser page lease (see above).

## Git

`packages/core/src/git/client.cjs` runs every Git command. It sets noninteractive credentials, named deadlines and output limits, normalizes results and validates refs. `GitError` carries the normalized fields for callers that want exceptions.

- Read helpers refuse mutating commands; commit, push, fetch and Worktree changes go through `write`. These are internal APIs, not a sandbox. A read-only tool for remote callers must expose specific queries, never raw Git arguments.
- Changes, sidebar totals and the commit/PR dialog pick the same comparison branch: the recorded branch, then the remote default, then main or master. A Changes panel override applies to that panel only.
- Known Worktree paths come from Project state after reconciliation; diff and file search don't re-enumerate Git. Removing a Worktree still rechecks Git and ownership right before deleting.
- Every registry write checks that each registered Project still has the Git identity it was saved with. A confirmed identity is kept until the folder's real path changes, the folder or its `.git` directory is replaced, or the repository's `config` or `config.worktree` changes, so a host with many Projects doesn't run three Git calls per Project on each write. Only a confirmed answer is kept, never a failure or a mismatch, and nothing is kept where the answer depends on more than those files: plain folders (a folder above can become a repository), a `.git` that isn't a directory in the folder, a config with `[include]`, and a folder or `.git` owned by another user (Git's `safe.directory`).
- Project images ask GitHub once per endpoint at a time: Projects opening together share an owner's lookup and the signed-in user's lookup in flight. Nothing is kept once it is answered, so the next window asks again.

## Pull requests

The Pull requests page (desktop and phone) lists PRs in the GitHub repositories of every recent Project, on every computer. Each computer answers `pull-requests:list` with its own `gh` account; clients merge the answers by PR URL (`mergePullRequestLists`), and the filter chips, search, sorting, each row's badge and stacks run client-side from `@milagre/shared/pull-request-list`. A stack is read from the list alone: a PR whose base branch is another listed PR's head branch in the same repository sits on that PR, so a stack shows only while both PRs are in the list.

- **Resolve, then search.** GitHub search rejects a query over 256 characters, and fails the whole query when one `repo:` in it is unknown or was renamed (a Project's `origin` can still name the old repository; `gh pr list` follows the rename, search doesn't). So `pull-request-list.cjs` first resolves every origin with one aliased `repository(owner,name)` query, which follows renames and returns null for what the account can't see, then searches the canonical names in chunks that fit. Each chunk follows GitHub’s page cursors. Above the 1,000-result search limit it pages each repository directly. A failed chunk becomes an entry in `errors`; the other chunks still answer.
- **Cost.** A list is cached a minute per state, resolved names an hour, a PR's checks (the hover card, `pull-requests:checks`) 30 seconds. Reads run in the background `gh` lane. Additions and deletions make a cold read take several seconds; the page shows the last answer meanwhile.
- **GitHub timeouts.** GitHub answers 502 or 504 when a GraphQL query runs past its time limit, and 100-row search pages with check counts did, so pages are 50 rows, and Merged, Closed and All stop at each search's newest 300 PRs instead of paging a repository's whole history every minute (Open is always read in full). `gh api` reports that as `HTTP 502`; gh's own commands (`gh pr view`, `gh pr merge`) as `non-200 OK status code: 504 … body: <GitHub's HTML error page>`. `ghTimeout` in `pull-request-review.cjs` recognizes both, plus a query that timed out inside a 200, and `ghMessage` turns them into "GitHub didn't answer in time (HTTP 502)". Reads (the PR list, the PR panel, the checks card, Babysit snapshots) go through `retryTransient`, which asks twice more after 1 and 3 seconds; the list halves its page each time. Writes never retry: a merge that timed out may have landed. When a list chunk still fails, its last good rows stay in the answer without an error for five minutes, then with "Showing the last pull requests loaded.", and expired repository names stay in use. The worktree PR pills (`pull-request-watch.cjs`) keep their last value and back off on their own. GraphQL has no ETags, so there is no conditional request to make.
- **Review requested** means the signed-in user is named in the PR's review requests. A request to a team the user is in doesn't count.
- **Opening a PR without a Chat.** `pr:*` commands accept a recent Project's own folder as well as Worktree folders, so the panel and the phone sheet open any listed PR.
- **Review agent** (Settings › Church). Review for me stays an Angelo task, so Angelo still picks the Project, model and computer and the agent checks out the PR head itself; the switch only adds an instruction to call `pr_review_report`. Findings live in `<dataDir>/pr-reviews.json` on the computer whose agent reported them, one review per PR URL, and never reach GitHub. A finding's id hashes its path, line and title, so a second review keeps what the user did with the same finding (sent, dismissed). A changed severity, explanation or suggestion reopens a sent finding. Open high-severity findings go to the PR's Babysit Heartbeat as one more change, through the same Routines queue the PR poller uses, so the Babysit level still limits what its agent does with them.
- **Babysit guard.** A babysit Run's turn carries a guard (`babysit-guard.cjs`) that refuses pushes, replies and re-requests above the Babysit level, and every merge, because nobody is watching it. In the originating Chat, a person answering a question or a permission request in that turn (`agent:answer-question` with answers, `agent:respond-permission`) lifts the guard for the rest of the turn before the answer reaches the agent, so "Merge" picked on a card merges. An Angelo runner keeps the guard for the whole pass, even after the owner answers a question or approves a tool. Answers from agents and Angelo's autopilot call `answerQuestion` directly and keep it. The merge denial points the originating Chat to `request_merge_approval`. This dedicated approval leaves the guard in place even on acceptance because the host performs the single approved merge.

## Browser pages

A Browser page belongs to a Chat on evidence, never on a name, title or URL.

- **Process lineage.** A Chromium process descending from a Chat's agent process belongs to that Chat. The host checks the process table every few seconds while an agent runs and whenever a client lists browsers. `lsof` runs only for browser processes not yet seen listening on loopback: a process keeps its DevTools port for life, and a PID with other arguments is a new process. Lineage is remembered once seen, because the MCP server or shell that launched a browser can exit while it keeps running. A browser is keyed by the GUID in its DevTools endpoint plus its PID, so a relaunch or reused port never inherits an old owner. Chats in one Worktree have separate agent processes, so they never see each other's browsers.
- **Inherited owner.** Every agent's environment carries `MILAGRE_BROWSER_OWNER` (a hash of its Chat id) and its own `AGENT_BROWSER_SESSION`, set where SessionManager and execution advisors start a session. A browser outside any agent's tree whose process, or one of its three nearest ancestors, holds a token of a Chat with a live agent belongs to that Chat. This covers agent-browser: its daemon detaches from the agent and keeps the environment, then starts Chrome with a cleared one, so the token is on Chrome's parent. Tokens are read with `ps -E` (macOS) or `/proc/<pid>/environ` (Linux), once per browser process. Lineage wins when both apply. Without the per-Chat session, every Chat would drive agent-browser's one default browser.
- **Attachment.** A browser no Chat started (the user's own, or one that left the agent's tree without its environment, such as `open -a`) is listed under "Other browsers on this computer". Attaching adds its pages to that one Chat, until the browser exits, the Chat detaches, or the daemon restarts. A browser another Chat's agent started is never offered.
- **Agent tools.** `browser_list`, `browser_attach` and `browser_detach` are bound to the agent's own Chat. They attach existing browsers; they never register a page by URL or name. Lineage stays first because it needs no prompt changes and a tool argument can't spoof it.
- **`@paradise`.** The Paradise row in the desktop and phone mention menus inserts `@paradise`. A standalone mention in the prompt adds a `<paradise_mention>` note that points the agent to this Chat's design space and its tools.
- **`@Browser`.** Agents already have a browser CLI, Playwright or a headless browser and often pick one over the Browser panel. `@Browser` in a prompt (offered in the `@` menu on desktop and phone) adds a `<browser_mention>` note to that turn telling the agent to do the request's web work with the milagre `browser_` tools. It is a prompt instruction for every provider, not a tool restriction.
- Only browsers with a loopback DevTools port qualify. `--remote-debugging-pipe` (Playwright MCP's default) has no endpoint to attach to.
- Opening a page in a device's Browser panel loads its address in that device's own WebView. Each device has its own navigation, inputs and sign-ins; ownership decides which addresses a Chat offers, not page state. Remote Chats' pages are covered in [computers.md](computers.md#browser-pages-on-another-computer).
- On macOS a release signed with the provisioning profile ([release.md](agents/release.md)) lets desktop Browser panel pages create and use Touch ID passkeys. They stay on that Mac, in that session (one per computer a page belongs to), and are not iCloud Keychain passkeys: Electron can't reach those for arbitrary sites. The phone's WebView has none: iOS gives a WebView passkeys only for the app's own associated domains or in a browser Apple entitles.
- Phones reach a page over a LAN or Tailscale address, else an authenticated Cloudflare Quick Tunnel to a per-origin proxy.

## Milagre's skills

The guides agents follow for Milagre's own features (artifacts, designs, browsers, simulators, native UI, computer use, QA, advisors) live in `packages/core/src/bundled-skills/`, which ships unpacked from the asar. The system prompt (`milagreInstructions`, `agents/events.cjs`) carries only what shapes every reply and the rules for messages from other Chats; how to use a feature lives in its tool's description and its skill, which Claude loads only when it uses the tool. The prompt and the descriptions name a skill through `skillRef` or `Milagre's <name> skill`, never a file path, and an agent loads it one of two ways:

- Claude gets the folder as a local plugin (`.claude-plugin/plugin.json`, `CLAUDE_PLUGIN`), so its Skill tool lists `milagre:<name>` and loads it without asking. The manifest leaves out the skills only a user or a PR action starts (`milagre-fix-ci` and the others) and `tldr`, so Claude never invokes them on its own.
- Every provider with the `milagre` tools gets `skill_read`. Codex has no per-session skill folder, so this is its only way.

However it is loaded (Skill tool, `skill_read`, or a file read or `cat` of the `SKILL.md`), the step is recorded as `skill_read` from `milagre`, and every Milagre tool row shows the Milagre icon with a plain title: "Milagre design skill", "Milagre show artifact".

## Context added to a turn

`startAgentTurn` (`runtime.cjs`) appends the blocks an agent needs next to the user's message: branch rules, the linked summary, Documents, invoked skills and the note on where the user typed. The agent keeps each one in its conversation, so `turn-digests.cjs` sends it again only when its text changed. A block is recorded only once its turn starts. Compaction, a new native session or an account switch clears the record for that Chat, so the next turn carries everything again. Delegation reports, mentions and Milagre notes are one-off and always go out.

## Window decoration

macOS draws traffic lights inside the content; Linux and Windows use an external native frame by default. The sidebar reserves space only when controls sit in the content. A Linux window manager that hides the frame doesn't move controls into the content, so no reservation is needed there.

`--window-decoration=overlay` hides the native title bar on Linux and Windows and turns on Electron's Window Controls Overlay. The renderer reads its geometry, on resize and fullscreen too, to keep the sidebar, panels and diff actions clear of controls on either edge.

The preload exposes the local window's decoration apart from the Project bridge, so a Project on another computer can't change the window's layout.
