# Rust profile owner (reads, lifecycle and file-backed settings)

`profile-owner` owns one Milagre data directory the way the Node daemon does, behind the same socket and client API, for **isolated copies only**. It takes the data directory's `runtime.lock` in Node's format, binds the socket Node derives for it, and answers the reads a desktop needs to show Projects and Chats, in Node's shapes. A frontend adopts it with `InstalledOwner::adopt_profile(data_dir)` (`experiments/rust-daemon-client`, feature `installed-owner`) with no client or UI change. It serves file-backed settings and their change events, plus local Project images. It sends no Chat messages and runs no provider. Chat writes, Links and remote services remain later checkpoints. GitHub avatar fallback is not implemented: image discovery uses saved icons and contained local files only, without ambient credentials or network access.

```sh
profile-owner serve --data-dir D --app-version V [--chats-home H] [--worktree-root W] [--cwd C] [--phone-lan HOST:PORT]
```

The arguments are `apps/daemon/src/cli.cjs serve`'s (`--name value` or `--name=value`). The first stdout line is Node's: `{"status":"ready","pid":…,"dataDir":<as passed>,"socketPath":…}`. It stops on `daemon:stop`, at the end of stdin (keep stdin open while it should run), and on SIGTERM, SIGINT or SIGHUP (handled from the first instruction, before anything is locked; each further signal retries a stop that failed).

## Isolation, authority and safety

- **One isolated copy.** D must be strictly inside a folder holding `MILAGRE-ISOLATED-COPY` (`milagre-owner-store`'s `Isolation`, made with `Isolation::create` or `milagre-owner-store prepare-copy`); the nearest such ancestor is opened with `Isolation::open`. The chats home and the Worktree root must be inside the same copy, and so must every Project it opens and every saved path it reads (`project:known` and `project:recent` leave others out). Node's defaults (`~/.milagre/chats`, `~/.milagre/worktrees`) are never inside a copy, so pass both.
- **Refusals kept.** `Isolation::open` refuses a copy that is inside or contains Milagre's own folders (`~/Library/Application Support/Milagre`, `~/.config/Milagre`, `~/.milagre`, `$MILAGRE_DATA_DIR`) or a Project or Link the installed Milagre registered or opened, and a copy where any Project holds a `.milagre/runtime.lock`. `owner_policy` adds the same folders under the account's home from the password database, so a `HOME` pointed elsewhere doesn't hide the real profile. Every check runs before anything is written; there is no path that opens a non-isolated profile.
- **Data dir lock exactly as Node.** `realpath(D)/runtime.lock` is taken with `RustOwnerLock` (`ownership.cjs` format: a 0700 folder, a 0600 `owner.json` written exclusively, `JSON.stringify(owner, null, 2)`, `processStartedAt` that Node's `staleOwner` reads as live), so a Node daemon and this owner exclude each other on D. A lock already there is refused whether live, stale or abandoned (Node takes the last two over); removing a dead owner's lock stays an operator's decision. The registry reads and every command check the lock is still ours.
- **Project and repository locks as Node's `ownProject`.** A Project is opened on its first `project:read`: for a Git Project `<common git dir>/milagre-runtime.lock` first, then `<project>/.milagre/runtime.lock` (through `ProjectStates`), released at stop.
- **Socket.** `milagre-owner-wire`'s `DataDirEndpoint` + `Server::bind_data_dir`: `/tmp/milagre-<uid>/<sha256(fs.realpathSync(D))[..24]>.sock`, hashed over Node's `fs.realpathSync` spelling (`node_realpath`: links resolved, every other part kept as given; on a case-insensitive volume a path spelled in another case keeps that case, where `realpath(3)` and the Rust client's `canonicalize` give the case on disk, so, as with the Node daemon, the Rust client finds an owner only when D was passed in its on-disk case), the folder 0700 (made if missing, never chmodded), the socket 0600. A socket file left there is removed only while the lock proves D is ours and only when it is a socket owned by this user; anything else is refused and left.
- **Never** connects to, stops or writes the installed Node daemon or the real profile, and never takes over a lock.

What it writes and removes at stop: D's `runtime.lock`, each opened Project's `.milagre/runtime.lock`, each Git repository's `milagre-runtime.lock`, the socket. What it writes and leaves, as Node does: a Project's `.milagre/` folder (0700) when the Project had none, made for its lock (also when the open then fails), and `/tmp/milagre-<uid>` (0700) when it was missing. Opening a Project whose saved state still holds long inline step details writes the detail sidecars Node's `readProjectState` writes on its read (content-addressed files under `.milagre/details`); a state Node saved has none to write. No state, chats.db row or registry is saved. Settings commands save the Node-format files below; keybindings reads also seed/migrate their files as Node does.

## What it serves

`daemon:status` is Node's shape: `pid, version (= --app-version), protocolVersion: 1, dataDir (real path), socketPath, closing, capabilities, methods`. Capabilities are only `snapshot-pages-v1` and `result-pages-v1` (no `desktop-commands-v1`). `methods` is exactly what it serves:

| Method                                                                      | Node source it mirrors                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project:known`                                                             | registry `list()` → `{path, name, openedAt}`, Chats home left out, newest opened first, `withOrigins`                                                                                             |
| `project:recent`                                                            | `recentProjects().list()` + `withHidden` (`project-settings.json`) + `withOrigins`, Chats home left out                                                                                           |
| `project:read [path]`, `[path, {state:true}]`                               | `readProject` of a recent Project: opens it, `{path, name, git, version, epoch, state}`                                                                                                           |
| `project:read [path, {state:false}]`                                        | server.cjs: `{path, name, git, version, epoch}`                                                                                                                                                   |
| `project:snapshot`, `state:read`                                            | an open Project's `{path, name, git, version, epoch, state}`; "Open the project before reading its snapshot." otherwise                                                                           |
| `chat:messages`                                                             | an open Project's Chat page; a recent Project nobody opened is read from its chats.db without opening it                                                                                          |
| `chat:message`                                                              | one message of an open Project with its step details read back from their sidecar                                                                                                                 |
| `chat:runs`                                                                 | `{runs: {}, seq: 0}` (nothing runs here)                                                                                                                                                          |
| `daemon:snapshot` (paged with `daemon:snapshot-page`), `daemon:result-page` | `runtime.snapshot()`: `{links: [], projects: [{path, name, state}…], runs, ports: {}, eventSeq}`, Projects in the order they were opened                                                          |
| `project:open`, `project:current`                                           | runtime.cjs `openProject`: a folder's Project opened, put first in `project-registry.json` and `recent-projects.json`; without one, the folder the host started in or the latest that still opens |
| `git:changes`, `git:history`, `git:diff-files`, `git:diff-file`             | git-ipc.cjs, through `milagre-git-read` in the folders of open and recent Projects; `git:changes` asks `gh` for the branch's pull request                                                         |
| `daemon:state-patches`                                                      | server.cjs: a connection that asks gets `project:state` as numbered patches against the last one it was sent, or `{resync: true}`                                                                 |
| `daemon:focus`, `chat:set-open`, `daemon:stop`                              | the wire's view tracking and stop                                                                                                                                                                 |

Every state answered is the Project's saved state as Node holds it in memory: matched with the Worktrees found now (`reconcile.rs`, a port of `project-state.cjs` reconcileState, which Node's `ProjectStates.read` applies and saves only with a later change), Chat summaries current (`withChatSummaries`), every message included (`wholeState`), JSON written as `JSON.stringify` writes it, in Node's key order (checked on every state the test reads; a Chat saved without a summary gets it last, after the fields reconcile adds, as Node's order is). Worktrees are discovered with `milagre-registry`'s `identify` (Git's Worktree list for a Git Project, the folder itself outside Git) on every `project:read`, as `readProject` does. Anything else answers Node's unknown-command error (`{code: "COMMAND_FAILED", message: "Unknown command: <method>"}`) and is not listed.

## File-backed settings and discovery (CP3)

28 additional commands, 43 advertised methods in total:

| Commands                                                                                        | Node-format files and effects                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `done:settings:read/save`, `context:settings:read/save`                                         | `done.json`, `context-settings.json`; normalization, patch merges and corresponding `done:settings` / `context:settings` events                                                |
| `linked:remote-enabled:read/save`                                                               | `remote-delegation.json`; cached boolean updated only after successful private-file writes; changed events                                                                     |
| `app-update:auto:read/save`, `limits:auto-switch:read/save`, `limits:resume-at-reset:read/save` | `app-update.json`, `limit-switch.json`; preserved unknown fields and Node defaults; only auto-update emits an event                                                            |
| `linear:enabled:read/save`, `linear:move-to-started:save`                                       | `linear/settings.json`; private directory/file modes, preserved unknown fields; only enabled save emits an event; no credential files read                                     |
| `keybindings:read/set-command/reset-command/reset`                                              | `keybindings.json`, `keybindings.seen.json`; JSONC, validation, new-default migration, unbound commands, broken-file protection, Node formatting and changed events            |
| `main-sync:read/save/default:read/default:save`, `project:set-hidden`                           | `project-settings.json`; unknown fields retained, Node pretty-printing and removal of empty Project entries; branch resolution uses the registry's bounded isolated Git reader |
| `app:version`, `project:image`                                                                  | launch version; saved icon or first local image from Node's candidate order. **No GitHub avatar fallback.**                                                                    |

Settings commands share the Profile command mutex. Publication takes the wire publication lock first, so snapshots
and event watermarks cannot race settings changes. Each write stages a new same-directory file and renames it;
failed writes publish no command event. The data-directory owner is rechecked before I/O and immediately before rename. Cached switch values change only after rename. Settings file access is
relative to pinned directory descriptors, with no-follow opens and regular-file/4 MiB limits; symlinks and special
files are refused on save. `project-settings.json` preserves Node's strict read-before-save behavior. These are
atomic replacement writes, not a power-loss durability or multi-file transaction claim (keybindings and its seen
sidecar are separate writes, as in Node).

Keybinding external edits are detected by a 20 ms metadata poll with a 150 ms debounce. It reads no file at startup
until a command or change requires it, deduplicates own-save events by Node's JSON serialization, and stops on
owner shutdown. This has not been performance-qualified. Image discovery pins the isolation root and Project
directories before file access, bounds images to 5 MiB and keeps symlink targets inside the Project.

## Known differences from Node

- **Disconnected subagents.** As Node's `markDisconnectedSubagents` does on each read, `project:read` of an admitted Project marks running subagents of Chats without a live agent session `unknown` (with `endedAt` and Node's "Session disconnected" activity), drops `backgroundTasks`, saves only when something changed and publishes `project:state`. A Project not yet admitted is answered marked in memory. Node also closes idle sessions on its own; a Rust session stays live until reload, delete or a session stop closes it.
- **No other first-load side effects.** Node's first `readProject` also asks again for unknown permission modes and migrates images (changes it saves), resumes Chats a quit stopped and continues queued messages (providers), names Chats with `titlePending`, sweeps Routine run Chats, recovers handoffs, closes stale suggestion cards and refreshes diff stats; `withWorktreeChats` brings back Chats saved in linked Worktrees. None of that happens here: the saved state is answered as reconciled in memory. At start Node also loads every recent Project with a pending turn (`resumeRecentProjects`); this owner loads nothing until a `project:read`. A data dir Node served last already holds the results of those saves.
- **No Project state events.** No `project:state` is published (Node publishes one on a scope's first `state:read` and on every change). Settings events and the wire's `daemon:stopping` advance `eventSeq`. Project `version` is always 1 and `epoch` is a new random id per run.
- **Registry without writes.** Node's `project:known` scans `~/Developer` and `~/.milagre/worktrees` for coordination files while the registry isn't marked `scanned`, and drops entries whose folder went away through a write that checks every entry with Git. Here: no scan, no write; an entry is listed only when its folder (and Git directory) resolves, links followed, to a real path inside the copy, so a gone entry and a link leading outside are both left out unread. Ordering compares `openedAt` by bytes (Node: `localeCompare`; the same for ISO timestamps). Saved paths outside the copy are left out of both lists.
- **Not served yet:** the Chats home (`project:read` of an existing one answers `NOT_SUPPORTED`), Links (`state:read`, `chat:messages`, `chat:message` of a `milagre-link:` scope answer `NOT_SUPPORTED`; the snapshot's `links` is empty), every Chat/state write, send, provider and account command outside the `chat-fixture` constructor (see CP4a and CP4b), Routine, phone RPCs (phone connections themselves: see "Phone access on the local network"), computer and `desktop:*`. `project:current` answers only on a connection that read a Project with options (the wire routes it to `project:snapshot`), as Node's does with a view.
- **Git discovery** is `milagre-registry`'s hardened `identify` (`/usr/bin/git`, no global config, a 3 s limit per command): it refuses repositories Node would open (a symlink at the top of a Git directory or under `refs/`/`worktrees/`, config includes, `core.worktree`, more than 4,096 entries under `refs/` and `worktrees/`, implicit bare repositories, Git directories outside the copy); object counts and hard-linked objects (`git clone --local`) are fine. Origins (`Registry::origin_url`) are read only from a verified identity inside the copy, with the same locked-down Git (no global or system config, no hooks or fsmonitor, the copy as discovery ceiling); Node runs `git remote get-url origin` in its own environment, so a global `url.*.insteadOf` rewrite applies there and not here. `originId`'s URL parsing is ported for the forms Git reports (equal to Node's on 25 forms) without IDNA or percent-encoding of hosts and paths.
- **Projects without a saved state** (opened in Node, never given a Chat: Node saves a state only after a change): read as runtime.cjs `readStoredState`'s `null`, reconciled into a fresh state (a Chat made for each Worktree); the Project is locked outside `ProjectStates`, its pages are empty and `chat:message` finds nothing, as in Node.
- **Chats removed by reconcile:** `chat:messages` answers an empty page for a Chat whose Worktree went away, as Node's state does; `chat:message` still finds such a message in chats.db.
- **Arguments:** `--app-version` is required (Node defaults to its package version); D must exist (Node creates it); `--cwd` is accepted and unused (it only picks `project:current`'s launch Project); only `serve` exists (no `status`, `stop`, `request`, `bridge`). Stdin EOF stops it (Node ignores stdin). Authentication (Windows) isn't supported.
- **Stop order:** Project and repository locks, then the socket, then D's lock (Node releases its runtime's locks, then closes the socket). A failed stop keeps the owner up refusing commands, as Node's does; `daemon:stop` or another signal retries it. Once stopped, D's lock is released even if waiting for the socket or the last request threads timed out (the exit status is then 1 and a socket file may stay, which the next owner removes); only an owner that never stopped exits still holding it, and says so.
- **`daemon:status` `dataDir`** is the real path; Node reports the argument as passed (the same when D is passed in its real spelling, which the Rust client requires of both).

## CP4a: synthetic multi-Project Chats

The ordinary CLI remains read/settings-only. The opt-in `chat-fixture` feature exposes the Rust library's
`start_with_providers(options, providers)` constructor for explicitly supplied synthetic providers; the CLI
has no provider-launch flag and does not discover accounts or executables. This is composition evidence,
not a production Chat owner or complete CP4.

One shared `ChatHost` owns the profile's `ProjectStates`, with the existing registry, repository and
Project locks. A send routes by its `projectPath`, `provider` and `model`. First writable admission
reconciles the read state in memory; a never-saved Project transfers its held lock without releasing it.
Rejected sends do not save that reconciliation. The fixture adds `chat:send`, `chat:send-status`,
`chat:all-messages`, `chat:search`, `chat:subagent`, `chat:queue-send`, `chat:queue-remove` and
`agent:interrupt` (GPUI's stop command). The default CLI advertises none of these additions.

Commands and 20 ms ticks share the profile mutex inside the wire publication transaction. State
events carry per-Project versions; run events retain sequence numbers; failed publication retains notices for retry, and persistence failure
and recovery are published. Focused Chat views remain separate per connection. Ownership is checked
before ticks, reads and shutdown; revoked Projects stop exposing runs and cannot write or launch work.
Active fixture shutdown force-ends turns before releasing locks. It does not prove provider suspension,
resume across process restart, or real child-process teardown.

`tests/chat_fixture.rs` uses marked throwaway profiles, the real socket and injected `MockProvider`s.
It exercises two Projects/providers/models, streaming, duplicate send receipts, queue/remove/send-now,
interrupt, saved/fresh Projects, active shutdown, lock replacement, save failure/recovery, focus/disconnect,
and rejected-send non-persistence. After Rust stops, Node's production store and an actual Node daemon
both reopen the writes and return identical messages/sessions; the daemon stops and Rust opens them again.
This is not a full Node differential of send semantics. Provider work is synthetic throughout.

## CP4b: Chat lifecycle and accounts (fake providers)

`start_with_fixture(options, providers, identities)` also serves 12 lifecycle and account commands:
`chat:delete`, `chat:reload`, `chat:fork`, `chat:detach`, `subagent:stop`, `chat:limit-switch`,
`chat:limit-resume`, `chat:limit-resume:cancel`, `accounts:list`, `accounts:scope`, `accounts:select` and
`accounts:assign`. `identities` stands in for Node's provider sign-in probe. They are advertised and executed
only with the fixture; `start` and the CLI answer them as unknown commands. Results, errors, the
`project:state` and `accounts:changed` events and saved files follow Node's. A command that has to stop a running
turn interrupts it, waits outside the profile lock and runs again, as Node awaits the interrupt.

Each case below is refused with "… isn't supported by the Rust owner yet." before anything is written or a
turn is cancelled:

- `chat:detach` (a Subchat's parent is a Delegation, which isn't served).
- `accounts:scope`/`accounts:assign` while the registry isn't marked `scanned` (Node's scan isn't ported).
- `chat:limit-resume` scheduling (cancel is served).
- `chat:limit-switch` continuing a turn without its agent session, or one saved with routing, guards or
  another provider.
- Stopping a Chat in a running Negotiation, deleting a Chat with a Heartbeat, or deleting a Chat with Designs
  (`artifacts/<id>/`) or page comments: Node cleans those up and this owner doesn't yet.

Accounts are read from `accounts.json` as Node reads them (a `scopes` array keyed by index), and writes check
that the accounts folder is a 0700 directory owned by the user, with Node's messages. Known differences:
`accounts:scope`/`assign` results carry no `limitedUntil`; `chat:reload` of a Chat that keeps starting turns
answers "The Chat kept starting new turns." where Node keeps waiting; `chat:fork` lacks Node's Link and
Chat-mode-change refusals (neither is served); an unreadable `accounts.json` fails the account commands one by
one where Node fails at start.

`tests/chat_differential.rs` with `tests/chat-differential.cjs` runs one scenario against this worktree's
Node daemon and the Rust owner on two copies of the same throwaway Node-format profile (fake providers on
both sides): 78 cases (73 calls, 5 state captures) and 17 events, equal (key order included) after
normalizing timestamps, turn ids, epochs and versions. Rust then stops, and Node's store reopens the Rust copy
with the same `accounts.json` and the same sessions and messages as the Rust run's last state (with Node's
reopen marking of disconnected subagents applied).
`tests/chat_fixture.rs` covers the opt-in boundary, refusals before any write (bytes compared), unchanged
`InstalledOwner` client adoption of all 12 commands, limit-switch continuation refusals and the accounts
folder check.

Remaining CP4 work: real provider composition and qualification, `chat:limit-resume` scheduling, Links,
Delegations, Negotiations, Heartbeats and Designs cleanup on delete, the Chats home, Node's registry scan,
and a full Node differential of send semantics.

## CP4c: real Claude and Codex Chats (opt-in)

A build with the `real-providers` feature started with `serve ... --provider-launch FILE` serves the Chat
commands of the fixture constructors with turns run by the real `claude` and `codex` CLIs. Without the option
(and in every other build) startup is unchanged: no Chat command is advertised. FILE is a JSON object with
exactly `skillsDirectory` (Milagre's bundled skills) and at least one of `claude` and `codex`, each exactly
`{program, home, configDirectory, path, user}`: the CLI's absolute path, the `HOME` and account folder
(`CLAUDE_CONFIG_DIR` or `CODEX_HOME`) it signs in from, its `PATH` and the user name. The file is at most
64 KiB, every path must already exist, and nothing in a request can choose any of these. The owner never reads
a credential; the CLIs use their own sign-in.

The rust-runtime adapters are bound to one folder (Codex also to one model), so a router per
provider makes an adapter the first time a Chat needs that folder (or folder and model) and routes each
Chat to it. A router keeps at most eight adapters: a ninth drops an idle one (no Chat routed to it), and a turn is
refused while all eight are in use. A Chat moves to another adapter only once its turn has started there; its old
session is closed afterwards, so a refused start leaves the Chat on its old session. A turn's folder must be an
existing folder named by its real path inside the isolated copy.

On stop the owner waits up to 10 s for every CLI process it started to exit, and fails the stop with
`AGENTS_RUNNING` otherwise. A process still running at exit keeps `runtime.lock` held (the owner exits without
releasing it), so neither Node nor another owner can open the profile under a live CLI.

Known differences from Node (also in MIGRATION-STATUS.md, CP4c):

- New Chats on real providers keep `titlePending`: no title model is wired for the real CLIs yet (CP5a names
  Chats only with an injected title model; see below). Node names them.
- Account identities are `NoIdentities`: `accounts:list` reports no signed-in identity.
- The CLIs get only `HOME`, the account folder, `PATH`, `USER` and `LOGNAME` (Codex also `LANG`); Node passes its
  whole environment and, for the default account, no `CLAUDE_CONFIG_DIR`.
- Images in a turn are refused.
- Text arrives in the CLI's own chunks; Node coalesces deltas, so `text-delta` counts differ.
- Claude runs without Milagre's MCP tools (Node hands the CLI its local MCP server), so its context is smaller
  (about 50k tokens against Node's 115k on the same turn).
- Node writes `local-mcp/endpoint.json`, `relay-identity.json` and `secrets-bin/` during these turns; this owner
  doesn't. (`checkpoints/`, `turn-defaults.json` and `.milagre/.gitignore` are written since CP5a.)

## Not ported from main yet

Found while catching up with main on 2026-12-21; each comparison test above leaves these out on purpose.

- **Opening:** a Project outside the isolated copy; `restoredChats`; the Chats home.
- **Chats:** waking a snoozed Chat; archiving Done Chats by themselves; images on an answer; secret and bug-report
  requests; continuing a Chat whose agent session is gone or that changes provider (the handoff).
- **Phone:** holding a first pairing until the computer allows it. Known phones reconnect as on Node.
- **Chats:** `typed`, `starter` and the tool gate; resuming a turn cut off by quitting (`resumeTurn`,
  `resumeStoppedAt`); `queueRefused` and `noQueue`; the per-Chat scratch folder; letting an agent read its saved
  tool results without asking.
- **Accounts:** a Claude session isn't replaced when the Chat's account changes, since accounts are read at launch.
- **Computers and Links:** Fleet access; other computers in `linked_overview`; dropping host Links at startup.
- **Angelo:** `lookup-cancelled` receipts.
- **Claude launch:** `ENABLE_TOOL_SEARCH` isn't set from the app's setting. Rust also waits for the undo snapshot
  before a turn starts, where Node starts both at once.

`tests/real_providers.rs` drives the composition with a stand-in Codex (Milagre's fake app server) through the
unchanged `InstalledOwner` client: the opt-in boundary, a bad launch file refused before the profile is taken,
a queued turn behind the first, an early Stop ending `cancelled`, and no CLI process left after stop.
`tests/real_qualification.rs` runs one script (a reply, a queued turn that reads a file in the scratch
repository, and a third turn stopped once it is busy) on this worktree's Node daemon (`tests/real-qualification.cjs
serve`) and on this owner, each on a copy of one new profile, compares messages, sessions, agent event order and
the files each wrote, then has Node reopen the Rust copy (`real-qualification.cjs reopen`). With a stand-in Codex it
runs in the ordinary suite; with the real CLIs it is ignored and runs only with `CP4C_REAL_TURNS=1`
(`CP4C_PROVIDERS`, `CP4C_SIDES` and `CP4C_OUT` narrow it and keep the recordings). The comparison asserts what
doesn't depend on the model: message roles, kinds and outcomes, the agent event order without `step-*` and
`context-usage` events, and the saved messages and session with ids, times, text, token counts and thinking steps
masked. `saved_real_recordings_match_node` (ignored; `CP4C_REPLAY=folder[=provider+provider],...`) runs the same
comparison offline on recordings `CP4C_OUT` kept.

The four CP4c review P3s are fixed in CP5a (below).

## CP5a: native turn records, titles, turn defaults and checkpoints (fake providers)

What the shared ChatHost (`rust-owner`) and this owner now do as Node does, with the Chat commands (the
`chat-fixture` build and a `real-providers` build with a launch file), each checked against this repo's Node daemon
on a throwaway Git Project:

- **Native turn records.** Each typed user message gets `native` once its turn starts (`{provider: "claude",
  prompt}` from the start's `promptId`, `{provider: "codex", turn}` from its `turnId`), as runtime.cjs's
  `chatEdits.started` writes it. Steered and queued messages keep their place. The real Claude adapter returns the
  sent user message's uuid as `promptId`, as claude-provider.cjs does.
- **Titles.** A new Chat's `titlePending` resolves like Node's title flow: the title model is asked with Node's
  system prompt and the first message, the reply read as chat-title.cjs reads it (`{"title"}` JSON, trimmed and cut
  to Node's length), `generatedTitle` set and `titlePending` dropped; an unusable reply or a Chat renamed meanwhile
  drops `titlePending` with no title. `start_with_title_model` injects the model. The real-provider build has none
  yet, so its new Chats keep `titlePending` (and their first-message title line) until an owner with a title model
  names them, instead of losing the title for good.
- **Turn defaults.** `turn-defaults.json` is read and written like turn-defaults.cjs: a send without its own reply
  style or TL;DR setting takes the last one chosen (`beforeSend`), and every turn starts with `compactWindow` from
  context settings. Claude launches with it as Claude Code's `autoCompactWindow` flag setting, as claude-provider.cjs
  does (0 or null leaves Claude Code's own); Codex ignores it, as Node's Codex provider does.
- **Checkpoints.** A port of checkpoints.cjs, checkpoint-files.cjs and checkpoint-runtime.cjs: each new task
  captures its Worktree before the turn (`beforeTask`) and finishes when the turn ends, before a message queued
  behind that turn begins its own checkpoint (ChatHost `set_turn_ended`; Node's checkpoint queue runs them in that
  order). Manifests go to
  `<data>/checkpoints/<uuid>/manifest.json` and contents to `checkpoints/blobs/<sha256>`, each written to a
  temporary file and renamed, folders 0700, files 0600, keys in Node's order. Capture lists files with
  `git ls-files -z --cached --others --exclude-standard` (filters, hooks, fsmonitor and submodules off, `GIT_*`
  cleared, 10 s and 16 MiB caps), reads each with `openat` under the Worktree, and blocks secrets, artifacts, files
  over 5 MiB, more than 100 MiB in all, and `.milagre/checkpoint-ignore` globs (Node's `path.matchesGlob`, ported
  with brace, class and extglob semantics). `checkpoint:list`, `checkpoint:preview` (token, 10 minutes, at most
  100), `checkpoint:restore` (a recovery checkpoint first, then each file only if it still holds what the preview
  saw) and `checkpoint:rewind` keep Node's results and error strings. A restore refuses a read-only shared Chat and
  a Link changing Chat mode, as runtime.cjs's `assertWritable` does. A restore that changed files adds Node's
  `checkpoint-restore` note to the transcript and a `<milagre_note>` to the Chat's next prompt (runtime.cjs
  `agentNotes`).
- **`.milagre/.gitignore`.** Opening a Git Project writes Node's runtime-state rules once (project-ignore.cjs),
  so the owner's own files stay out of Git and out of checkpoints.
- **Advisors.** Node creates `<data>/advisors/` only when it saves an advisor; with none, neither owner has the
  folder, which the differential checks.

**Evidence.** `tests/cp5a_differential.rs` with `tests/cp5a-differential.cjs`: one seeded Node-format profile and
Git Project (tracked, untracked, executable, ignored, secret and checkpoint-ignored files), the same 60 cases on
Node's daemon with fake Claude, Codex and title models and on this owner with `MockProvider`s and the same title
function, compared result by result: sends, titles, native records, turn defaults, prompts and `compactWindow`
the providers got, checkpoint list/preview/restore/rewind including errors, a message queued behind a running turn
with its own checkpoint, a restore on a read-only Chat, the files on disk after each restore and the channels each
command announced: 8 call, 6 state, 41 checkpoint, 5 disk and 7 provider-turn cases. 0 differences, 5 runs in a row
after the last change. Then Node reopens the Rust profile and
reads the same checkpoint list, preview files, sessions and messages. `tests/checkpoint_node.rs` checks 1,107 glob
and path pairs against Node's `path.matchesGlob` and the secret and artifact patterns read out of
checkpoint-files.cjs (it found 14 differences first).

**Review P3s from CP4c, fixed with failing-first tests:**

- The Router makes a new adapter on a thread of its own; its turns wait (an interrupt is kept for the start, a
  close drops the turn) and start once it is made, so no folder or bundle read happens under the host lock.
- The Claude adapter rechecks the owner's data lock and the Project's real path before each launch and fails the
  start with "Claude launch authority was revoked"; `real.rs` passes `owned(data_lock)` as for Codex.
- `Provider::failed()` (false by default, Claude and Codex report a failed worker or overflowed queue): the Router
  drops a failed adapter, keeps its last events and makes a new one on the folder's next turn.
- `tests/support/mod.rs` `idle()` waits for every sent turn's end event, no run and no queue, not 1.5 s of quiet.

Found on the way: the ChatHost's new `compactWindow` and `messageId` start fields made both configured adapters
refuse every turn ("Unsupported fixture turn configuration"); they now accept them. rust-runtime's chat:patch oracle
read Node's handlers from runtime.cjs after Node moved them to `runtime/chat-lifecycle.cjs`; it now reads them there
and passes.

**Cold review, fixed with failing-first tests:**

- A queued message's turn began while the previous checkpoint was still open, so it got none and the previous
  checkpoint's "after" snapshot caught the queued turn's edits. The turn end now closes the checkpoint inside the
  ChatHost's event fold, before the queued message starts.
- Real Claude turns never got `native` records: the adapter's start result had no `promptId`.
- The real-provider build cleared every new Chat's `titlePending` with no title.
- Claude refused every turn once a compact window was set in Settings.
- An adapter still being made when the owner stopped was dropped without `shutdown()` and outside the drain. A
  making thread now hands its adapter over through a slot; once the Router has shut down it shuts the adapter down
  itself, and the drain waits for that and the adapter's processes.
- Claude rechecked the owner's authority only before a worker's first turn; it now checks before every turn.
- `tests/support/mod.rs` counted any `turn-*` event but `turn-started` as a turn end.
- `checkpoint:restore` had no `assertWritable` (the Link-free part is ported).

**Closed after CP5a:** checkpoint capture, finish and restore run on their own ordered queue off the profile lock,
and a send answers once its start capture is in (a held queue still serves reads); a title model call gets Node's
`signal`, aborted at the 15 s timeout; `worktrees[*].diff` refreshes 1.2 s after a file-changing step or turn end and
on a Project's first read (the differential compares it); the Claude adapter measures usage against
`state.compactWindow` (the setting, then Claude Code's `get_context_usage`); an event with `limitResumeAborted`
discards its message's checkpoint.

**Known gaps (CP5b):** one root per Worktree (Link roots are CP5b), and `checkpoint:list`, `preview` and `rewind`
admit the Project where Node's `rootsFor` reads it read-only; the Worktree parts of `assertWritable` (a Worktree
changing Chat mode or in a shared Chat), which need Links; usage-limit continuations: the ChatHost records no
`limitTurn`, so `chat:limit-resume` stays refused and nothing schedules, sweeps or runs one (or emits
`limitResumeAborted`); diff refreshes on focus (`focused`, `focusedChat`) and `worktree:refresh-diffs`; real title
models; a prompt cut at 300 UTF-16 units that splits a surrogate pair becomes U+FFFD where Node keeps the lone
surrogate.

## CP5b: a Chat's agent tools through command:list/describe/run (fake providers)

With Chats on, the owner answers `command:list`, `command:describe` and `command:run` as runtime.cjs does for an
agent's Chat, through the same dispatcher shape (`{text, images: [], isError}`, "Command unavailable for this
caller", Zod's "Invalid arguments" text). `src/agent_tools.json` is the contract: the served tools' names,
descriptions, input schemas and annotations as Node's `createCommandDispatcher` lists them, and the JSON Schema of
each tool's Zod parsing (strict, strip or passthrough objects, defaults, trimmed strings), which
`milagre_tools::schema::parse` applies. `node tests/agent-tool-contract.cjs --check` fails when it is stale.

Served, 13 tools:

- **Plan:** `tasks_read`, `tasks_set`, `task_update`, `phase_set`, a port of chat-plan.mjs folded through the new
  ChatHost `update_plan` (a `plan-updated` event, as Node's ChatHost.updatePlan publishes it).
- **Management reads:** `project_list` (registry without the Chats home, `inScope`), `worktree_list`, `chat_list`,
  `chat_read` (progress, pending approvals and questions, queue, last messages), `chat_search` (now honouring
  `archived`, in the shared search too).
- **Management changes:** `chat_stop` (Negotiation and waiting gates, limit-resume cancelled, interrupt when busy),
  `chat_update` (title, archive with Node's `sessionPatch`, the Negotiation and Heartbeat refusals, session close),
  `chat_create` through Node's operations journal `local-mcp/operations.json` (sha256 ids and canonical
  fingerprints, pending then complete, a reused requestId with other arguments refused, a pending retry reconciled
  from the session's `localMcpOperations`, otherwise Node's "uncertain" refusal). New ChatHost `empty_chat` reuses
  the starter Chat as Node's `starterChat` picks it (same Worktree, no messages, no read-only reason, handover,
  Routine or fork); `send` uses the same rule now.
- **`linked_overview`:** Node's "No Worktrees are linked to this Chat." when no registry Link touches the Project.

Scope is the Chat's own Project plus `local-mcp/chat-grants.json`, each checked as Node's `validateProject` does
(registered, real path spelled the same). A Project outside it is allowed only for a Chat in Full mode;
otherwise this owner refuses, where Node shows an approval card.

**Evidence.** `tests/cp5b_differential.rs` with `tests/cp5b-differential.cjs`: two seeded Git Projects (eleven
Chats covering archived, Subchat, lost Worktree, queued and held, snoozed and done, background subagent, generated
title, existing plan, advisor) and a grant, the same script on Node's daemon with fake providers and on this owner
with `MockProvider`s: **129 cases, 89 of them `command:run`**, every tool and its error paths, list and describe, caller keys
spelled another way, `chat_create` retries and journal conflicts, journal and grant files with loose modes (Node
keeps using them, so does this owner), a Chat archiving itself (archived, then "Chat is unavailable or archived"), both Projects' states after each change, the journal file's bytes and
modes, and `chat_stop` on a running turn with its interrupt count. **0 differences** on repeated runs. The test also
checks that `command:list` serves exactly the contract's tools.

The cold review's fixes (see MIGRATION-STATUS.md): exact caller keys, no panic on a pending retry for a Project
that isn't open, a management tool rechecking its caller afterwards, fsync for private writes, one-Chat reads with
the ownership check, and `empty_chat` refusing a Link changing Chat mode.

**Known gaps:** approval cards for Projects outside scope; linked Worktrees (`linked_overview` refuses when a Link
exists); a Project admitted by its first Chat write announces `project:state` lazily (the differential drops the
duplicate Node sends with the agent event); unopened registered Projects (this owner's `project_read` needs the
recent list); the other tools (`chat_start`, `chat_set_mode`, `chat_respond`, `chat_fork`, `chat_edit`, `delegate`,
`worktree_*`, designs, artifacts, browsers) are unserved, and so is the HTTP MCP endpoint agents reach them by.
The Chats home is left out of `project_list` and `validateProject`, where Node lists it; harmless while this owner
doesn't serve the Chats home at all. `empty_chat` refuses a Project with `adoptionPending` or `releasedAt` as
Node's `assertWritable` does; the Worktree checks (changing Chat mode, a shared-Chat preparation) wait for Links.

## CP5b: OpenCode, Pi, Antigravity, Kiro and Grok Chats (opt-in, fake providers)

The provider launch also takes `opencode` and `kiro` (`{program, home, path, user}`) and `pi`, `antigravity` and
`grok` (`{program, home, configDirectory, path, user}`, the folder being the profile Milagre owns for the agent:
`PI_CODING_AGENT_DIR`, `GEMINI_HOME`, `GROK_HOME`). Their adapters come from `milagre-agent-providers` through
`milagre_rust_runtime::agent_providers`; a router per provider keys them by folder, since each
adapter's instructions are fixed. All OpenCode adapters of one owner share one `opencode serve` per program, stopped
with the owner; Pi's adapters share `listPiModels`' cache; ACP agents report the owner's `--app-version` in
`initialize`.

The owner expects the app to have prepared Antigravity's and Grok's profiles (`prepareAntigravityProfile`,
`prepareGrokProfile`) and never makes them itself. Only HOME, PATH, USER and LOGNAME (plus the profile variable)
reach these CLIs, so API keys in the app's environment (OpenRouter for Pi, `OLLAMA_HOST`) are not passed; Pi still
reads the sign-ins in `$HOME/.pi/agent`.

**Evidence:** the providers' differentials in `experiments/rust-agent-providers` (Node session against Rust adapter
on the same fake) and `tests/real_providers.rs` here: OpenCode, Pi and the three ACP agents each run a first and a
queued turn through the installed-owner client against their fake CLI, and no process outlives the owner's stop.

**Known gaps:** `agent:models` is not served for any provider (each crate lists its own models); no command
classifiers, MCP servers, images or advisor modes for these providers (each asks instead, see the crate README).

## CP5c: linked Worktree reads, chat_fork and unopened Projects (fake providers)

Served on top of CP5b, 18 tools now (`tests/agent-tool-contract.cjs` SERVED, contract regenerated):

- **Linked reads** (`src/agent_tools/linked.rs`): linked-worktrees.cjs `sides` from the registry snapshot, the
  registry's `linked_worktrees` and each Project's active Worktrees (registry `identify`); `linked_overview` with
  linked-summary.cjs's blocks (status words, background count, last reply clipped, archived Chats left out, newest
  first, per-Worktree and total caps dropping the oldest Chats, `neutralizeTags`, open Delegations and Negotiations
  from `delegations.json`); `read_linked_chat` (label, ranges, steps without thinking, Delegation and Chat-message
  senders, 40,000-character cap); `linked_git` (status, diff, staged diff, log with limit and path) and
  `search_linked_files` (`git grep -F`, 200 lines) through git/client.cjs's analysis-only Git: no `GIT_*`
  variables, no prompts, hooks, fsmonitor, submodule recursion, external diff, textconv or repository filters;
  `read_linked_file` with Node's path containment (real paths, symlinks followed) and the 2 MB cap.
- **`chat_fork`** through the operations journal, reconciled from `localMcpOperations` on a pending retry as Node's
  `reconcile` does for `chat_create` and `chat_fork`, and the lifecycle fork Node's `chat:fork` runs.
- **Registered Projects that aren't open:** the management tools read them as Node's `readProject` does (opened
  and locked here on first read), not only Projects in the recent list.

**Evidence.** `tests/cp5c_differential.rs` with `tests/cp5c-differential.cjs` (reusing the CP5b harness): the CP5b
fixture plus a linked Worktree (`alpha-feature`), a third Git Project that is registered but never opened, two
registry Links (whole Project and Worktree to Worktree), archived, untitled and step-carrying Chats, tracked,
modified and untracked files: **74 cases, 62 `command:run`**, every linked tool from three callers with their
error paths (unlinked Worktree, outside paths, `-` arguments, missing files, a directory, unknown Chats, ranges),
`chat_fork` retries, conflicts, archived, missing message and unknown Chats, management reads of the unopened
Project from a Full Chat, and the states after each change. **0 differences** on repeated runs; CP5a and CP5b
(now 134 cases) stay at 0. The Worktree diff counts and the `linked_git` channels are left out: Node's diff
refresh runs when `git status` wakes its watcher, and the owner refreshes diffs only after a turn and on a Project's first read.

**Known gaps:** shared Link Chats (Link-scope keys and Worktrees with `sharedChat`) are refused; `chat_start`,
`chat_set_mode`, `chat_respond`, `chat_edit`, `worktree_create/remove/link/unlink`, designs, artifacts and
`browser_list` are unserved; Projects outside scope are still refused instead of an approval card; Delegations
(`delegate`, reports, Subchats, `conclude_negotiation`, `delegation_detach`) and the HTTP MCP endpoint are not
ported.

## CP5d: approval cards, chat_set_mode, chat_respond and chat_start (fake providers)

Served on top of CP5c, 21 tools now (`chat_start`, `chat_set_mode`, `chat_respond` added; contract regenerated):

- **Approval cards in the caller's Chat** (`src/asks.rs`, `src/agent_tools/approvals.rs`): Node's
  `PendingPermissions` per live session. A card a tool raises (`mcp-<uuid>`, kind `other`, tool `Milagre`) goes out
  as an `agent:event` `permission-request` through the session's event queue, so the ChatHost lists it in the run's
  approvals; `agent:respond-permission` settles it (and emits `permission-resolved`), Full mode allows at once, and
  the turn's end, an interrupt or closing the session cancels it. A caller with no live session gets
  `PERMISSION_APPROVAL_REQUIRED`, as Node's `confirm` does.
- **Projects outside the Chat's scope** ask "Allow this Chat to access …?" instead of being refused: Allow once
  runs the tool, Always allow writes `local-mcp/chat-grants.json`, deny and a cancelled card give Node's texts.
- **Waiting off the lock.** A command that waits on a card, a permission-mode change or an answer leaves the
  profile lock and polls for it in 20 ms steps; once it settles the command runs again from its start with what it
  already got (cards by their place in the command, mode changes and answers by Chat, sends and journal entries by operation),
  so nothing is asked, sent or journalled twice.
- **`chat_set_mode`** (local-mcp-host.cjs `setMode`, `checkMode`): no running agent, the ancestor rule, the card
  when the mode is more than the caller's, then `agent:set-permission-mode`.
- **`chat_respond`**: own Chat, nothing waiting, the requests only the user answers, `suggest` outside the
  family, the family rules (approvals and dismissals stay the user's, Full answers a Subchat's question alone),
  and the approval and question cards with Node's titles, details and answer summary.
- **`chat_start`**: through the operations journal (a pending retry finds the message it sent, or its queued
  entry, by `operationId`), archived and model checks, the mode card with the prompt in its detail, files and
  images from the Chat's Worktree (absolute, real, inside), the sender line and `chat-message` context, the asked
  mode set after sending, and the mid-turn note for providers that can't steer.

**Evidence.** `tests/cp5d_differential.rs` with `tests/cp5d-differential.cjs` (the CP5c fixture, Node's
`PendingPermissions` on the fake sessions): **83 cases**: Allow, Always allow (with a kept "maybe" first), deny,
interrupted and turn-ended cards for out-of-scope Projects; `chat_set_mode` from four callers (no agent, unknown
Chat, lowering, deny, allow, no live caller); `chat_respond` over a provider approval and question from the Chat
itself, a stranger, an ancestor and a family member (every error path, the approval and question cards, null
answers, suggest); `chat_start` over unknown, archived, model-less and Worktree-less Chats, relative, missing,
outside and non-image files, an empty prompt, a caller with no live agent, a declined card and its uncertain retry,
an allowed card with an attachment and its replayed retry, an asked mode and effort on a Codex Chat, and a model
switch; the states after each change. **0 differences** on repeated runs; CP5a, CP5b and CP5c stay at 0.

**Known gaps:** `agent:models` isn't served, so `chat_start` checks no effort against the model catalog (the
differential runs Node with an empty catalog); suggesting an answer to a Subchat and the Subchat answer follow-up
(`subchatEscalation`) aren't ported; `agent:answer-question` stays internal; two identical `chat_start` requests
while the first waits on its card share nothing (the second reads the pending journal entry as uncertain, where
Node hands it the first's result). Concurrent scope requests from one caller raise a card each (Node shares one), and image
attachments are read under the profile lock.

## Phone access on the local network (opt-in)

`--phone-lan HOST:PORT` (or `Owner::start_phone_lan`) serves phones the Node daemon paired, from the same data directory, without pairing them again. It reads D's own `relay-identity.json`, `mobile.json` and `devices.json` through `milagre-remote`'s `node_profile` (see `../rust-remote/README.md`, "Node pairing store"), so the phone sees the same host ID, box key and token it kept from Node. It only runs inside an owner, so every isolation rule above applies: the files are those of an isolated copy, read and written under D's `runtime.lock`, and each hello checks the lock is still ours. Pass a loopback or LAN address of your own; Node's default is `0.0.0.0:8798`.

What `src/phone_lan.rs` keeps from `apps/daemon/src/lan-host.cjs` and `phone-channels.cjs`:

- `GET /v1/hello` answers `{"v":1,"hostId":…}` (`no-store`); `/v1/phone?id=<hostId>` upgrades to a WebSocket; anything else, a wrong host ID, more than 16 phones or 4 per address answers Node's bare 404.
- The first binary message is the hello (4 KiB at most, 15 s); text frames close with 1003. Refusals are Node's `0x04` + `{"t":"error","code":"bad-hello" | "bad-token" | "unknown-phone"}` (a desktop hello or a stored-kind mismatch adds `"reason":"kind"`), then the socket closes.
- A known phone's reconnect refreshes its `lastSeen` in `devices.json` as Node's `seen` does. The pairing window starts closed, as after a Node restart, so an unknown phone is refused; nothing opens it yet.
- After the hello, sealed `ping` answers `pong`, `req` answers `503` with a JSON error (multi-part uploads wait for their last part, 64 at most), `live-open` answers `live-close` 1011; anything else closes. WebSocket pings go out after 30 s of silence and a second silent interval closes the socket.
- It stops with the owner: `finish` closes the listener and every phone before D's lock is released.

Refused at start, writing nothing, when phone access is off in D (`mobile.json` missing, off or without a token), its device store is unreadable, or the local network switch is off (`"lan": false`).

Not done yet: forwarding `req` to the Chats and settings this owner serves (Node forwards them to its HTTP bridge), live sockets, `batch`, opening the pairing window and new pairings from the apps, paired desktops (computers) and their approvals, a relay carrier with the same identity (`relay-host.cjs`: host proof, multiplexed rooms, retired and draining identities, hooks), Tailscale and tunnel routes, and status for the apps.

`tests/phone_lan.rs` (2) runs the Node oracle `../rust-remote/tests/node-profile-node.cjs pair` in a new isolated copy (Node's own `phone.cjs` turns phone access on and pairs a phone through `phone-channels.cjs`), then starts the owner on that data directory with the LAN host on `127.0.0.1:0`: `/v1/hello` names Node's host ID, other paths and a wrong host ID are 404, the phone Node paired connects over a real WebSocket with the token it kept and gets `pong` and a `503` response, its `lastSeen` moves forward with `pairedAt` and its name kept, a stranger gets `unknown-phone`, a wrong token `bad-token`, a text hello is closed, the port is closed after `finish`, `relay-identity.json` is byte-identical, and Node's `accept` afterwards still takes the phone as known, without adding it, under the same host ID. The second test refuses the LAN host for a profile with phone access off (writing no identity or device file) and with `"lan": false`.

## Checks

```sh
cd experiments/rust-profile-owner
cargo test                                   # needs Node 24 and the repo's npm ci; run with env -u ELECTRON_RUN_AS_NODE from a Milagre terminal
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

- **Original CP1 unit coverage (8):** argument parsing; isolation lookup refuses a data dir outside any copy, a copy around a registered Project and the account home's Milagre folders; reconcile (read fields, idempotence, a Chat made for a Worktree without one, no saved state); `originId` forms.
- **`tests/refusals.rs` (8), the binary without Node:** the socket path is the Rust client's own derivation (0600 socket, 0700 folder), and for D spelled in another case it is Node's `paths.cjs` socket, not the client's; SIGHUP, SIGTERM and SIGINT each stop it with lock and socket gone; a registry entry linked to a repository outside the copy is left out of `project:known` and its origin never read, while a repository inside keeps its origin; `owner.json` is byte-for-byte `JSON.stringify(owner, null, 2)` with the keys in Node's order, 0700/0600; a second owner by path or by a symlinked alias is refused with the lock unchanged; stdin EOF releases lock and socket; a data dir outside a copy and the copy root are refused before any write; the installed profile and `~/.milagre` are refused with their lock untouched, and a chats home or Worktree root under `~/.milagre` too; a dead owner's lock is refused and left byte-identical; a regular file at the socket path is refused and left (and the lock released), a crashed owner's socket is replaced.
- **`tests/origin_node.rs` (1):** `originId` against Node's own module on 25 remote forms.
- **`tests/node_differential.rs` (1)** with `tests/node-differential.cjs`, everything in one new copy under the system temporary folder (HOME, data dir, chats home, Worktree root, Projects):
  1. Projects with saved Chats are written with Node's `saveProjectState`: `alpha` (plain folder: 3 Chats, one archived, a subagent transcript and a step detail in sidecars, Unicode) and `beta` (Git repository with an origin remote: 1 Chat); `gamma` (plain) and `delta` (Git) are empty folders. This repo's Node daemon (`cli.cjs serve --data-dir D --app-version 0.0.0-test --cwd / --chats-home … --worktree-root …`, `HOME` in the copy) registers all four with `project:open` (and writes no state for `gamma` and `delta`), hides `beta`, then a second run records 138 cases through `apps/daemon/src/client.cjs` (unopened-Project page, refusals before opening, `project:read` in every form, the Projects without a saved state, snapshots, `state:read`, pages with `turns`/`limit`/`before`, `chat:message` with a sidecar detail, `chat:runs`, unknown Projects, an unknown command, the snapshot whole and paged, and `project:open` of a subfolder, a missing folder, wrong values and each Project, with both lists after each) and stops with `daemon:stop`.
  2. The Rust owner serves D; the same 138 cases through the same Node client equal Node's, key order included. Normalized: `epoch` and `version` of `project:read`/`project:snapshot`/`state:read` (each host numbers its states in its own random epoch) the snapshot's `eventSeq` (events that host published) and `openedAt` in both lists. Its status is Node's shape with exactly the methods above. Node's `serve` on D fails meanwhile ("Milagre state is already owned").
  3. `InstalledOwner::adopt_profile(D)`, `known_projects`, then for each of the four Projects `project(path).connect`, `load_view`, `runtime_snapshot` + `accept_snapshot`, a Chat page, `project_read`, `state_read`, `chat_runs`: all succeed, unchanged client.
  4. `daemon:stop`: exit 0, socket, D's lock and the four Project and two repository locks gone. `gamma`'s empty `.milagre` (which Node left) is removed before the Rust run, and the only difference the run leaves is that folder made again (0700) for the lock; every other entry of the copy is byte-identical (content hash, mode, type).
  5. With Node serving D, the Rust owner refuses (D's lock) and leaves Node's socket; a Rust run stopped by stdin EOF leaves the copy byte-identical; Node then serves D again and answers the 42 reads as it did before the Rust runs.

These are reads of throwaway data on macOS (arm64), not evidence about live profiles, sends, events or performance.

CP3 checks also include `tests/settings_differential.rs` (production Node -> Rust -> Node on one marked throwaway
profile, per-command results/error shapes, JSON key order, file bytes and relevant events), `tests/image_node.rs`
(eight local-image cases against Node with explicit offline account/Git callbacks), and `tests/main_branch_node.rs`
(plain folder, unborn repository, main, master and remote HEAD against Node resolveBase). Unit regressions cover
failed-save memory retention, leaf/parent symlinks, replaced profile directories, strict unreadable Project settings,
extensionless configured image paths and Project replacement after path validation. The CP1 adoption/read/rollback
suite remains unchanged apart from the expanded advertised methods.

Settings reads deliberately do not follow symlinks; keybinding malformed-JSON diagnostics mirror the tested V8
forms but are not a general guarantee across Node/V8 versions. No live-profile takeover, provider/network avatar,
permission-failure differential, crash/power-loss, or desktop/phone UI qualification is claimed.
