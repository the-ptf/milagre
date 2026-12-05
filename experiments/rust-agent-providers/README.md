# milagre-agent-providers

Provider adapters for the Rust ChatHost beyond Claude and Codex. Each provider module implements `adapter::Driver`;
`adapter::Adapter` turns it into a `chat_host::Provider` (event queue, one session task per Chat generation, answer
receipts). Behaviour follows the Node session classes in `packages/core/src/agents`.

## OpenCode

`opencode::adapter(Config, check, lifetime)` ports `OpenCodeSession` (`opencode-session.cjs`) on the shared
`opencode serve --stdio` server (`opencode-server.cjs`), with `opencode-events.cjs`, `start-watch.cjs`, the model list
functions of `opencode-model-list.cjs`, `opencode-text.cjs` and `@milagre/shared/opencode-models`, and the permission
requests of `permissions.cjs`.

The owner builds `Config` once: the `opencode` program (`None` gives Node's missing-CLI notice), the session
environment it captured (HOME, PATH, USER, OpenCode's profile dirs), the precomputed `sessionInstructions(...)`, the
bundled skills directory, the server's directory (`os.tmpdir()`'s real path), the command classifiers (`Policy`), and
the `Servers` registry its sessions share. `OpenCodeDriver::list_models` is `listOpenCodeModels`;
`OpenCodeDriver::stop_servers` stops the shared servers for an owner shutting down (Node dropped
`stopOpenCodeServers`; its servers stop only after their 30 s idle).

HTTP is a small loopback-only HTTP/1.1 client with an SSE reader (`opencode::http`). The Basic auth password is made
per server, sent only to that server's loopback origin, and never logged.

### Not ported, and what happens instead

- **Milagre's MCP server and the Project's MCP servers** (`linked`, `mcpExtras`, `registerMcp`): no server is
  registered, so the session has no `milagre_*` tools and the session rules carry no rule for one. Ungated Milagre
  tools (`isUngatedMilagreTool`) don't apply.
- **Command classifiers** (`commandRisk`, `babysitDenial`, `writesRemote`): `Policy` hooks the owner fills in (for
  example from `milagre-command-policy`). Without them the session fails safe: auto mode asks about every command, no
  command offers Always allow, and a babysit Run's commands are denied.
- **Advisors and side questions** (`analysisOnly`, `sideChat`, `executionAdvisor`): not supported; every session gets the
  ordinary rules.
- **Images**: prompts are sent as text only; the adapter keeps the `Provider` default that refuses image turns.
- **Linked Worktrees added mid-Chat** (`updateWorkspace`, `WorkspaceAccess.learned`): roots are fixed by the first
  turn's request, so a root added later isn't auto-allowed in auto mode and the user is asked.
- **SessionManager around the session**: text-delta batching, idle close, the retry after `sessionClosed`, the limit's
  `accountId`, `canStart` and `setPermissionMode` between turns (the adapter refuses `set_mode`). A turn queued behind a
  session that closed itself (a failed resume) fails with `start_failed` instead of opening a new session.
- **The browser owner token**: the owner passes the Chat's environment; the session forwards it to OpenCode's shell
  environment and keeps `MILAGRE_BROWSER_OWNER` and `AGENT_BROWSER_SESSION` out of the shared server's.
- **OpenCode Go usage and one-shot text** (`opencode-text.cjs` beyond `helperModel`, the usage read): not ported.
- **Process tree**: stopping a server signals its process group (SIGTERM, then SIGKILL after 2 s); descendants that
  left the group aren't followed as `killTree` would.
- Two Node races are ordered instead of copied: a message sent while a start is still in flight waits for that start
  to settle, and Starts waiting on a turn resume only after the handler that ended it has emitted everything.

### Tests

`tests/opencode_differential.rs` runs each scenario through Node's real `OpenCodeSession`
(`tests/opencode/node-driver.cjs`, run as `node` with `ELECTRON_RUN_AS_NODE` removed) and then through the adapter,
both against the scripted fake `tests/fixtures/opencode/fake-opencode.cjs`, and asserts identical events, start
results, answer outcomes and requests to OpenCode after normalising uuids and timings. It fails when `node` is
missing. `tests/opencode_models.rs` checks the model functions against `tests/fixtures/opencode/models.json`; rerun
`node tests/opencode/record-models.cjs` after changing `model-inputs.json` or the Node functions.

## Pi

`pi::adapter(PiConfig, check, lifetime)` ports `pi-session.cjs`, `pi-rpc.cjs`, `pi-events.cjs`, `pi-extension.cjs`,
the pure parts of `pi-profile.cjs`, `ollama.cjs` and `@milagre/shared/pi-models`, and the parts of `SessionManager` a
Pi session needs (`turnMode`, the `sessionClosed` retry, a new session when the cwd changes, the 10-minute idle close,
`withBrowserOwner`).

`PiConfig` carries everything the owner captured once: the `pi` program (or none), arguments, the base environment
(HOME, PATH, USER, provider keys), the Milagre-owned profile directory, both session instruction texts, the bundled
skills directory, the model source and the command policy. Nothing reads the ambient environment.

Each generation runs on its own thread with a current-thread runtime. Node continues an awaited RPC reply as a
microtask after the whole read that carried it; the port handles the records of one read together and wakes the
awaiting flows after them, so a steer's reply and the text it streams land in Node's order.

### Checks

- `tests/pi_differential.rs` runs each scenario through Node's `PiSession` (`tests/pi/node-driver.cjs`) and through
  the adapter, both against `packages/core/src/agents/fixtures/fake-pi-agent.cjs` (wrapped by
  `tests/fixtures/pi/recording-pi.cjs`, which records each launch). It compares the events, start results, answer
  outcomes and launches (arguments, folder, environment), normalising only uuids and timings. It fails when `node`
  is missing.
- `tests/pi_listing.rs` runs `pi::listing::model_source` (`listPiModels`) and Node's `createPiModels` against the
  same stand-in Ollama (a loopback HTTP server) and stand-in Pi, with Ollama up and down, and compares the listing,
  the profile's `models.json`, its links to the user's Pi files and how often Pi is asked (once, then cached).
- `tests/pi_models.rs` compares the model functions with Node's answers recorded in
  `tests/fixtures/pi/model-outputs.json`; regenerate with
  `env -u ELECTRON_RUN_AS_NODE node tests/pi/models-node.cjs > tests/fixtures/pi/model-outputs.json`.

### Not ported

These Node dependencies have no Rust port yet. Where one would allow something, the adapter asks instead.

- **Command classifiers.** `commandRisk` and `writesRemote` come in through `PiConfig::commands` (`CommandPolicy`).
  Without one, a command always asks, in Auto too, with no reason and without Always allow in this Chat.
- **Babysit and escalation guards, advisor modes.** `turnGuards`, `babysitDenial`, `analysisOnly`, `executionAdvisor`
  and side Chats are not ported; every tool call that Node would refuse outright shows a permission card instead.
- **MCP servers.** No linked `milagre` server and no MCP extras: `MILAGRE_PI_MCP` is always `[]`.
- **Linked and read-only Worktrees.** The host's start request carries no workspace roots, so only the cwd counts as
  the workspace and the workspace note names only it; late-root learning in `WorkspaceAccess` is not ported.
- **Subagents.** Pi has none in Node either.
- **Images.** The adapter keeps the `Provider` default and refuses image turns.
- **Model listing.** `pi::listing::model_source` ports `listPiModels`, the 6-hourly `pi update --models` catalog
  refresh included, but it reads only a plain-HTTP loopback `OLLAMA_HOST` (any other counts as Ollama down). The
  user's Pi folder is `$HOME/.pi/agent` from the session's environment.
- **SessionManager restarts** for a changed tldr setting, account, ambient secrets, `canStart` or `rewind`; the 50 ms
  stream batching, which the host owns.
- **Process tree.** Stop kills Pi's process group, not descendants that left it. Unix only.
- **Spawn errors** other than a missing program show the OS error text, not Node's.
- **Ordering.** Ollama's `modified_at` sort compares UTF-16 code units, where Node uses `localeCompare` (the same for
  the timestamps Ollama sends).
- **Process exit.** Like Node, Pi reports a crash as the turn's `turn-failed`, not as `Exited`. The generation then
  ends; the next start opens a new one that resumes `request.resumeId`.

## ACP agents: Antigravity, Kiro and Grok

`src/acp` ports `packages/core/src/agents/acp-session.cjs` (AcpSession) with `antigravity-acp.cjs`, `kiro-acp.cjs`
and `grok-acp.cjs`, on `milagre-acp`'s transport and event mapper. `acp::antigravity`, `acp::kiro` and `acp::grok`
build an `Adapter<AcpDriver>` from an explicit `AcpConfig`: command, args, harness, env, instructions, skills
directory, temp root, interrupt grace and the optional classifiers below. Nothing is read from this process's
environment.

### How it is checked

- `tests/{antigravity,grok,kiro}_differential.rs` run each scenario through the real Node AcpSession
  (`tests/acp/node-driver.cjs`) and through the Rust adapter against the same fake agent
  (`tests/fixtures/acp/fake-agent.cjs`), then assert identical records (every event, what each start resolved with,
  each answer's outcome) once ids, uuids, clocks and temp paths are normalised. The `echo` fake also reports the
  prompt blocks, cwd, `mcpServers`, model, mode and effort it received, so the wire is compared too.
- `tests/pure_parity.rs` checks the model lists (`packages/shared/src/{antigravity,kiro,grok}-models.mjs`) and each
  agent's config functions (model and effort resolution, crash detail, login/subscription/usage-limit detection,
  Grok's `normalizeCall`, Antigravity's env and spawn, permission cards and option picking) against
  `tests/fixtures/acp/pure.json`, which `tests/acp/record-pure.cjs` records from Node. A second test reruns the
  recorder, so a stale fixture fails.
- Both need `node` on PATH and fail without it. Run them with `env -u ELECTRON_RUN_AS_NODE`.

### Not ported, and what happens instead

Each gap fails safe: the agent asks, or the feature is absent.

- **Milagre's MCP server and linked tools.** `session/new` always sends `mcpServers: []`, so there is nothing to
  reduce after a non-fatal MCP error, Grok's bare `use_tool` names never resolve to a `milagre` tool, and no Milagre
  tool is ungated.
- **command-risk.cjs and permissions.cjs `writesRemote`.** Both are optional closures on `AcpConfig`
  (`command_risk`, `writes_remote`). Without `command_risk`, Auto asks before every Kiro and Grok command. Without
  `writes_remote`, every command counts as writing remotely: Allow covers one call and no command card offers
  Allow for this Chat.
- **Babysit guard, escalation, `analysisOnly` and `canStart`.** Not ported; no turn is refused or escalated by them.
- **Antigravity brain subagents.** Not routed; their calls show as the main agent's.
- **Images in the prompt.** Only text blocks are sent.
- **Kiro's `deleteThrowawaySessions`.** Not ported: it applies to throwaway text sessions (titles, commit
  messages), which this driver doesn't run.
- **A permission mode change mid-session.** The shared `Adapter` has no command for it; each turn applies the mode
  its start request names.

### Known differences from Node

- **Wire order.** Node handles lines that arrive in the same read as an answer before the code awaiting that
  answer resumes; Rust handles every line in wire order. The fake sends `available_commands_update` before the
  `session/new` answer, where both agree.
- **Spawn failures** other than a missing executable keep the Rust `io::Error` text, not Node's.
- **Server requests other than `session/request_permission`** get `milagre-acp`'s -32601 message, not Node's
  "Milagre does not support X."
