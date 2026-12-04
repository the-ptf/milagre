# milagre-agent-providers

Provider adapters for the Rust ChatHost beyond Claude and Codex. Each is a `Provider` built on `adapter::Adapter`;
behaviour follows the Node session classes in `packages/core/src/agents`.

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
- **Model listing.** `listPiModels` (Ollama over HTTP, a short-lived Pi asked for `get_available_models`, the 5-minute
  cache and the catalog refresh) is not ported: the owner injects a `ModelSource`. Its pure parts are:
  `ollama_entries`, `ollama_provider`, `models_config_text`, `hidden_providers`, `reported_models`, `link_user_pi`.
- **SessionManager restarts** for a changed tldr setting, account, ambient secrets, `canStart` or `rewind`; the 50 ms
  stream batching, which the host owns.
- **Process tree.** Stop kills Pi's process group, not descendants that left it. Unix only.
- **Spawn errors** other than a missing program show the OS error text, not Node's.
- **Ordering.** Ollama's `modified_at` sort compares UTF-16 code units, where Node uses `localeCompare` (the same for
  the timestamps Ollama sends).
- **Process exit.** Like Node, Pi reports a crash as the turn's `turn-failed`, not as `Exited`. The generation then
  ends; the next start opens a new one that resumes `request.resumeId`.
