# Node daemon drift: chat-brbl base to main (2026-12)

What changed in the Node daemon protocol between the Rust backend's base (`f25dc4d97`, the merge-base of
`origin/main` and `origin/milagre/chat-brbl`) and `origin/main` as merged into this branch (`9b6ec81da`), and
what it means for this client, the profile owner (`experiments/rust-profile-owner`) and the GPUI Preview's
called-command list (`experiments/rust-desktop/owner-coverage.mjs`).

Sources compared: `command-contracts.json` (schemas resolved through `$defs` and compared canonically),
`apps/desktop/electron/preload.cjs` (the renderer allowlist), `apps/daemon/src`, `packages/core/src` and
`packages/shared` event and state names.

## Summary

| Area | Count | Breaks the client | Breaks the profile owner | GPUI called list |
| --- | --- | --- | --- | --- |
| Commands added | 106 (347 to 448) | No, additive | No | Not called |
| Commands removed | 5 | Preload parity test only | No | Not called |
| Commands renamed | 0 | | | |
| Commands reshaped | 45 | No (args are `Value`) | Settings and keybinding saves, fixed | 15 called, all additive |
| Native (Electron-only) added | 9 (60 to 69) | No | No | Not called |
| Event channels added | 10 (44 to 54) | No | No | Not subscribed |
| Event channels removed | 0 | | | |
| Handshake and `daemon:status` | unchanged | No | No | No |
| Snapshot shape | unchanged for the fields read | No | No | No |
| Providers added (grok, opencode, pi) | 3 | `chat_actions` refused them, fixed | Not affected | Enum widened |
| Settings files | 3 changes | No | compactWindow, Device notes default, keybinding catalog, fixed | No |

Fixed on this branch: `41bc8eb59` (client), `c34461f52` (profile owner). Typed calls for main's desktop commands:
`8b94c7ae0`.

## Handshake, status and transport

- `daemon:status` keeps its fields (`pid`, `version`, `protocolVersion: 1`, `dataDir`, `socketPath`, `closing`,
  `capabilities`, `methods`) and the two-step form: `project:open`, `daemon:snapshot` and `computers:*` still
  appear only in `daemon:status [{commands:true}]` after `desktop-commands-v1`.
- `apps/daemon/src/server.cjs` is split into `daemon-connection.cjs` (framing, auth, paging) and
  `daemon-methods.cjs` (dispatch). Wire framing, `snapshot-pages-v1`, `result-pages-v1` and request ids are
  unchanged; this client's frame tests and the `rust-owner-wire` suite pass against main.
- `packages/core/src/runtime.cjs` is split into `runtime/*.cjs`. `project:read` still loads the Project; the
  snapshot fields the client reads (`projects[].path`, revision, pages) are unchanged.
- Per-method deadlines moved into `@milagre/core/slow-methods` (`SLOW_METHODS`), with new entries for
  `connectors:*`, `import:*`, `artifact:set-page-share-paused`, `storage:*`. This client has one
  `request_timeout` for every method, so a caller that runs those slow commands sets a longer
  `ClientOptions::request_timeout`. Not a break; a gap if GPUI starts calling them.

## Commands removed (5)

`artifact:apply`, `mcp:definition`, `mcp:save`, `mcp:saveUrl`, `mcp:remove`. Preload no longer sends them. The
client's `renderer_commands.rs` is regenerated from preload (349 to 450 names: these 5 out, 106 in), so `call()`
refuses them and accepts main's new names. Neither GPUI nor the profile owner calls them.

## Commands added (106)

None is needed by the client's existing API, and GPUI calls none of them. Grouped:

- **Chat:** `chats:search`, `chat:fork`, `chat:edit`, `chat:locate`, `chat:btw`, `chat:btw-stop`, `chat:btw-read`,
  `subagent:stop`, `advisor:create`, `subchat:create`, `checkpoint:rewind`, `canvas:chat-mode`.
- **Accounts and secrets:** `accounts:code`, `secrets:status`, `secrets:list`, `secrets:set`, `secrets:update`,
  `secrets:delete`, `secrets:log`, `secrets:import`, `secrets:import-logins`, `secrets:sharing`, `secrets:share`.
- **Orchestrator (Angelo):** `orchestrator:read`, `:projects`, `:computers`, `:settings:save`, `:send`,
  `:call:warm`, `:assistant:open`, `:task:{project,sidebar,undo,move,delete,reroute,dismiss,answer,start,cancel,message}`,
  `:message:images`, `:memory:{import,save,forget}`.
- **Voice (out of scope):** `voice:status`, `voice:prepare`, `voice:synthesize`, `voice:cancel`,
  `app:voice-turns-prepare`, `app:voice-speech`, `app:voice-speech-reset`, `app:voice-finished`.
- **Artifacts and designs:** `artifact:set-page-share-paused`, `artifact:reply-comment`, `artifact:update-comment`,
  `artifact:delete-comment`, `design-library:{list,chats,add,update,rename-page}`, `design-system:read`.
- **Connectors and email:** `connectors:{list,check,add,update,remove,sign-in,cancel-sign-in,sign-out,access,tools,movable,move,moved,dismiss-moved}`,
  `email:connect`, `email:disconnect`.
- **Pull requests and GitHub:** `pull-requests:list`, `pull-requests:checks`,
  `pr-reviews:{read,counts,fix,set-status,settings:read,settings:save}`, `github:issues`.
- **Validation, import, folders:** `project-validation:read`, `project-validation:save`, `validation:run`,
  `validation:stop`, `validation:log`, `import:scan`, `import:run`, `project:scan-children`,
  `folder-repos:detect:read`, `folder-repos:detect:save`.
- **App and shell:** `app-icon:get`, `app-icon:set`, `deep-link:ready`, `file:reveal`, `baguette:status`,
  `browser-panel:imported-sites`, `dictation:corrections`, `dictation:correct`.

Nine of these are native (Electron handles them, the daemon never sees them): `app-icon:get`, `app-icon:set`,
the four `app:voice-*`, `browser-panel:imported-sites`, `deep-link:ready`, `file:reveal`.

Typed calls added on `InstalledProject` (see CONTRACT.md): `chats:search`, `chat:fork`, `chat:delete`,
`subchat:create`, `advisor:create`, `advisor:stop`, `advisor:retry`, `subagent:stop`, `accounts:list`,
`accounts:scope`, `accounts:assign`, `secrets:status`, `secrets:list`. Everything else stays reachable through
`call()`.

## Commands reshaped (45)

Argument schemas changed for `simulator:list`, `simulator:frame`, `simulator:input`, `browser:input`,
`terminal:open`, `artifact-preview:register`, `artifact:sharing-status`, `artifact:page-shares`,
`artifact:share-page`, `artifact:revoke-page-share`, `artifact:get`, `artifact:delete`, `artifact:add-comments`,
`skills:list`, `worktree:create`, `keybindings:set-command`, `keybindings:reset-command`, `context:settings:save`,
`routines:update`, `routines:create`, `mcp:check`, `mcp:toggle`, `mcp:signIn`, `local-mcp:create`,
`local-mcp:update`, `local-mcp:enableClient`, `git:generate`, `editor:open`, `project:choose-folder`,
`link:create`, `link:update`, `link:send`, `canvas:link-restore`, `chat:send`, `chat:limit-switch`, `chat:patch`,
`chat:search`, `accounts:assign`, `agent:update-cli`, `agent:set-permission-mode`, `accounts:add`,
`accounts:select`, `accounts:login`, `accounts:cancel`, `accounts:remove`.

Almost all are additive: a new optional field, a widened enum (the provider enum gains `grok`, `opencode`, `pi`)
or a reordered enum. The client passes arguments as `serde_json::Value`, so none breaks it.

GPUI calls 15 of them. Each is additive for an existing caller:

| Command | Change |
| --- | --- |
| `chat:send` | `githubIssue`, `prAction.projectId`; provider enum widened; compact for Codex, Pi and ACP agents |
| `chat:patch` | `snoozed_until` |
| `chat:limit-switch`, `accounts:assign`, `accounts:select` | provider enum widened |
| `agent:set-permission-mode` | enum order only |
| `worktree:create` | `githubIssue` |
| `terminal:open` | `command` |
| `canvas:link-restore` | `chatModeTransition`, `sharedChat` |
| `context:settings:save` | `compactWindow` |
| `keybindings:set-command` | command enum is main's catalog (see below) |
| `skills:list` | argument may be `null` |
| `artifact:get`, `artifact:delete` | also accept a Project library form (`projectPath` instead of `chatId`) |
| `artifact:add-comments` | `quote`, `images`, `w`, `h` per comment |

## Events (10 added, none removed)

Added: `browser-panel:close-chat-pages`, `browser-panel:close-page`, `chat:btw-event`, `connectors:changed`,
`design-library:changed`, `orchestrator:changed`, `pr-reviews:changed`, `pr-reviews:settings`,
`provider-updates:changed`, `voice:model`. The channels GPUI subscribes to (`accounts:changed`, `agent:event`,
`canvas:links-changed`, `chat:limit`, `link:state`, `notification:waiting`, `project:state`,
`pull-requests:changed`, `computers:*`, `daemon:stopping`) are still published from the same places. The client
delivers every channel as `Notice::Event` with its name as a string, so new channels break nothing.

## Settings the profile owner writes

The profile owner reimplements Node's settings files, so main's changes there did break its settings
differential. Fixed in `c34461f52`:

- `context:settings` gains `compactWindow`: a finite number rounded to the nearest 1,000 and clamped to
  100,000..1,000,000, or `null`.
- Device notes are on by default (#1292): with no `device-notes.json` the setting reads `{enabled:true}`; an
  unreadable or symlinked file still reads as off.
- The keybinding catalog follows main: `messages.search`, `worktree.new`, `orchestrator.open`,
  `pull-requests.open`, `chat.sendStay`, `browser.reopenTab`, `simulator.focus` added; `grid.toggle` and
  `designs.toggle` removed; `theme.toggle` moved from `mod+shift+t` to `mod+shift+m` when `browser.reopenTab`
  takes the old key; `fn`, `globe` and `function` are valid key names. Stored `designs.toggle` rules are dropped
  as retired. Main drops `grid.toggle` from the catalog without retiring it, so Node (and the profile owner,
  matching it) reports an old `grid.toggle` rule as an issue rather than dropping it silently.

## Providers

`grok`, `opencode` and `pi` are new providers. `InstalledProject::chat_actions` refused them; fixed in
`41bc8eb59`. Model lists come from the daemon, so nothing else in the client names providers.

## Coverage after the drift

`owner-coverage.mjs --gpui experiments/rust-gpui`: GPUI calls 138 commands, none removed on main.

- Dedicated Rust runtime (default served set): 40 of 138 (29%).
- Profile owner, its 43 asserted `daemon:status` methods (`--served`): 34 of 138 (25%). The earlier 30 of 112
  (27%) was measured against the `chat-tie0` GPUI checkout; the bigger denominator is GPUI's own growth, not
  lost coverage.
