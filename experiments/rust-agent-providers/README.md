# milagre-agent-providers

Rust ports of Milagre's provider adapters, each a `Driver` behind the shared `Adapter`.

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
