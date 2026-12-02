# Providers

How Milagre runs agents other than Claude and Codex (over the Agent Client Protocol, or Pi's RPC mode for local and hosted models), and how the host owns provider Accounts.

## ACP client

Antigravity, Kiro and Grok run over the Agent Client Protocol: JSON-RPC over stdio. `acp-session.cjs` is a generic client; each agent supplies its command, environment, modes, model ids, sign-in and login errors (`antigravity-acp.cjs`, `kiro-acp.cjs`, `grok-acp.cjs`). Another ACP agent is configuration, not a new client.

- A Chat starts with `session/new` and resumes from its saved id without replaying history as new output. Milagre's instructions and the `milagre` MCP server attach when a session is created.
- `session/request_permission` goes to the approval cards; requests that are really questions use the question card.
- Stop sends `session/cancel`. A session that doesn't confirm within a few seconds is killed (with the process group below it) and replaced on the next turn.
- ACP can't steer a running turn. A message sent while the agent works becomes the next turn; Stop drops it, as it drops a steered message on Claude and Codex.
- Before the first Chat, a short-lived empty session discovers the model list, without prompting, authenticating or attaching tools. Concurrent lookups share one per Account; Account changes invalidate it; failures retry on the next read. A static catalog stands in for a missing or signed-out agent.
- Compaction: Milagre advertises `clientCapabilities.session.compaction`, and an agent's `compaction_update` draws the same divider as Claude's (Compacting context, then the tokens before and after). ACP carries no token counts, so the `usage_update` before the compaction is the size compacted and the one sent while it runs is the size left. ACP has no request to start a compaction, so Compact now appears only once the agent lists `compact` in its `available_commands_update` (saved per Chat as `nativeCompact`, the provider that offered it). Milagre then sends `/compact` as the whole prompt, holding its instructions for the next prompt, since agents run a slash command only when it leads. An agent that compacts without a `compaction_update` still closes the divider: the turn ended normally, so the context it reports is what's left.
- Model ids carry a provider prefix (`antigravity:`, `kiro:`, `grok:`), so a Claude or GPT model run through these agents never resolves to the same model on its own provider through a saved default.

## Antigravity

Google's Antigravity agent (`agy_acp_server`) runs the Gemini and partner models the Google Account offers.

Rejected: the Gemini CLI (`gemini --acp`). Google refuses its sign-in for personal Google accounts and points them to Antigravity, so it works only with Workspace or Code Assist accounts or API keys. The costs of Antigravity are a large separate download, a sign-in URL printed on stdout, and upstream hang and cancel bugs the session must survive.

- **Install.** Milagre installs and updates the agent itself. The ACP registry lists URLs without hashes, so each release is pinned in `antigravity-install.cjs`; a platform without a pin is unsupported, never guessed.
- **Modes.** Ask is `default`, Auto is `auto_edit`, Full is `yolo`. Antigravity holds a cancel until its background commands finish, and starts each command in its own process group, which is why Stop kills the group.
- **Models.** The agent reports one model per thinking level, `<Family> (<Level>)`. Milagre groups them into one model per family with the levels as efforts, and keeps a per-family table to the agent's own ids because they are irregular. `(Thinking)` is part of a label, not an effort.
- **Subagents.** ACP says nothing about them, so `antigravity-subagents.cjs` reads the transcripts the agent writes under its home's `brain/` while children run. These are undocumented internals: every read is best effort, and without them a launch stays a plain step.
- **Usage.** The agent reports none. `antigravity-usage.cjs` refreshes an access token from the profile's `acp_token.json` in memory (the agent owns that file; Milagre never writes it) and calls Cloud Code's undocumented quota endpoint. Every failure becomes the ordinary unavailable state, keeps the last good numbers and never logs a token.

## Kiro

AWS's Kiro agent runs on a Kiro license's credits.

- **Install.** Milagre doesn't install Kiro; the user installs kiro-cli and signs in with it. Milagre runs `kiro-cli-chat`, found beside the real path of the `kiro-cli` launcher, else in the app bundle, or `MILAGRE_KIRO_PATH`. Never the launcher: `kiro-cli acp` fails until the CLI's own setup has linked `kiro-cli-chat`.
- **Engine.** It starts as `kiro-cli-chat acp --agent-engine v3`. Rejected: v2, the default. v3 reports each model's credit multiplier and efforts, sets effort through an option that appears after each model switch, lets read-only commands run without asking (v2 asks for every command), and can delete sessions.
- **Models.** Auto is recommended. The picker shows the credit multiplier where others show the context window. Discovery and helper sessions are deleted afterwards because Kiro keeps every session in its history. GPT's `none` effort is left out: Milagre's efforts are thinking levels.
- **Approvals.** Kiro's `mode` names its agents (Default, Spec, Plan), not approvals, so Milagre never sets it. `autopilot` stays on in every mode; supervised mode would ask again after every edit Ask already approved. Milagre's mode decides what reaches a card: Ask shows every request; Auto runs edits inside the Chat's folders and sends commands through `command-risk.cjs`, which parses chained and nested commands and asks only for risky ones (reaching outside the Worktree or hard to undo), saying why; Full asks nothing. The filter can't see inside a script, so it trusts a script in the Worktree as it trusts the Worktree's files.
- **Account.** One, whoever kiro-cli is signed in to. Identity Center sign-in needs an org start URL and region, so it happens in a terminal. Milagre reads `kiro-cli whoami` (method and email only), adds no Kiro Accounts and starts no sign-in; `addAccounts` is false.
- **Helpers.** Titles, handover briefs, dictation cleanup and commit messages on a Kiro Chat use one small-model turn in a throwaway session.
- **Cost.** Each turn's credits come from the `session_info_update` Kiro sends before the turn ends. The month's credits come from `kiro-cli chat --no-interactive /usage`, which is free but slow and leaves a session record, so it runs rarely, in a temp folder, and never holds up other providers' numbers. Calling the backend directly would need kiro-cli's token store.
- Kiro's subagents stay plain steps.

## Grok

xAI's Grok Build agent (`grok`) runs on the Grok subscription (SuperGrok or X Premium+) or an `XAI_API_KEY`. Grok models also reach Milagre through Pi with an API key; this provider is the one that uses the subscription.

- **Install.** Milagre doesn't install Grok; the user installs it (`curl -fsSL https://x.ai/cli/install.sh | bash`, `irm https://x.ai/cli/install.ps1 | iex` on Windows) and updates it with `grok update`. Milagre finds `grok` on the PATH or in `~/.grok/bin` and starts `grok agent stdio`, the ACP server. Verified against 1.0.92; the floor in `cli.cjs` is that release.
- **Profile.** Grok runs from a Milagre-owned profile, `accounts/grok` (`GROK_HOME`), whose `auth.json` is a link to the user's (`$GROK_HOME/auth.json`, default `~/.grok`), so the user's `config.toml` (permission mode, allow rules, models, MCP servers) and hooks don't load, and their sign-in, refreshes included, stays one file. Every process starts as `grok --permission-mode default agent stdio`.
- **Approvals.** Grok still reads the user's `~/.claude/settings.json` allow rules and runs some writes (`mkdir`, `touch`) on its own, and no setting turns either off. So the profile holds a `PreToolUse` hook (`grok-profile.cjs`) that answers `ask` for every tool call except reads (`read_file`, `list_dir`, `grep`, `glob`): Grok runs hooks before any rule, and an `ask` reaches `session/request_permission` whatever an allow rule, a saved grant, a safe command or always-approve says. Milagre's mode then decides, as on Kiro and Pi: Ask shows every request, Auto runs edits inside the Chat's folders and sends commands through `command-risk.cjs`, Full asks nothing. Read-only turns (`/btw`) and Subchat wakes refuse writes the same way they do on the other ACP agents. The hook runs as `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, so it needs no shell; a hook that crashes fails open, so it does nothing but read the tool name. Rejected: Grok's `yoloMode` and `autoMode` session options (set only at `session/new`), and its `read-only` sandbox, which blocks no network on macOS.
- **Models.** Read from an empty `session/new`: `models.availableModels` carries each model's efforts (Grok 4.5 has no `xhigh`). Until Grok is signed in, `grok-models.mjs` lists the models Grok Build 1.0.92 reported. Effort is the `reasoning_effort` option (`low`, `medium`, `high`, `xhigh`), set as a plain string: Grok rejects the `{ value }` object form with `-32602`.
- **Account.** One, whoever `grok login` is signed in to. Signed in means the profile's `auth.json` link resolves to a file, or `XAI_API_KEY` is set; checking reads no token and starts no process. Milagre adds no Grok Accounts and starts no sign-in; `addAccounts` is false.
- **Helpers.** Titles, handover briefs, dictation cleanup and commit messages on a Grok Chat use one `grok-4.6` turn in a throwaway session. Grok keeps those sessions in its history.
- **Usage.** Not read: the row is unavailable and hidden.
- Grok's subagents stay plain steps.

## Pi

The Pi coding agent (`@earendil-works/pi-coding-agent`) in RPC mode: one JSON record per line on stdio (`pi-rpc.cjs`, `pi-session.cjs`). It runs the computer's local Ollama models and every hosted provider Pi is connected to (OpenRouter, Groq, xAI, DeepSeek, Mistral, Gemini, Bedrock and the rest), so Milagre gets them all through one adapter. Pi is the harness because Ollama serves models, not an agent loop, and a provider key is not an agent.

Rejected: an Ollama provider of its own over Claude Code and Ollama's Anthropic-compatible API (works, but Claude's account, usage and limit logic would apply to models that have none), a Milagre-owned agent loop (weeks to reach tools, edits and approvals), and T3 Code's whole-profile approach of running the user's `~/.pi` as it is (their extensions and skills would load, and a local model's prompt would stop being small).

- **Install.** The user installs Pi (`npm install -g @earendil-works/pi-coding-agent`, 1.5.0 or later). Milagre finds `pi` on the PATH; `cli-update.cjs` refuses to update it. Pi is signed out when it could run nothing: no Ollama answering on `OLLAMA_HOST` (default `127.0.0.1:11434`), no provider key in the environment, and no provider connected with `pi auth login` (`piReady` in `pi-profile.cjs`).
- **Profile.** Pi runs from a Milagre-owned profile, `accounts/pi` (`PI_CODING_AGENT_DIR`; Ollama-only builds used `accounts/ollama-pi`, renamed on first use so old sessions resume), with `PI_OFFLINE=1` and `PI_TELEMETRY=0`, so the user's own Pi settings, extensions and skills don't load. The profile links the user's `~/.pi/agent/auth.json` (sign-ins) and `models-store.json` (catalogs Pi fetches, OpenRouter's list for the key among them), and copies the custom providers from their `models.json` under Milagre's own `ollama` provider. Pi locks the resolved file, so the linked `auth.json` is safe to share. Every few hours a model list runs `pi update --models` online to refresh those catalogs; RPC mode only reads them.
- **Subscription sign-ins stay out.** `openai-codex`, `google-gemini-cli` and `google-antigravity` are never listed, and an Anthropic account (OAuth) sign-in hides Anthropic: Milagre covers those with Claude, Codex and Antigravity, and Anthropic's consumer terms don't allow a Pro or Max login in another harness. `ANTHROPIC_OAUTH_TOKEN` is removed from Pi's environment. A Chat that names one of them is refused with a message instead of run.
- **Models.** Ids are `pi:<provider>/<model>`; a model id may itself contain `/`. Local models are read from Ollama on every list (`/api/tags`, `/api/show`, `/api/ps`), so a model pulled a moment ago shows at once; only ones that can call tools are listed, ones that can think get Low, Medium and High, and the context window is the loaded model's, else its `num_ctx`, else 32K (Ollama picks 4K, 32K or 256K by VRAM). Hosted models come from a short-lived Pi's `get_available_models`, cached for five minutes; their thinking levels follow `reasoning` and `thinkingLevelMap` (xhigh and max only where mapped), and their description carries Pi's price per million tokens. The picker heads each provider's models and finds them by provider name, on desktop and phone. A Chat's model that isn't listed (Ollama stopped, a key removed) stays its model: neither app swaps in another one, so a local Chat never moves to a paid model on its own. Ollama Chats saved `ollama:<name>` ids and the `ollama` provider; both load as Pi's (`currentProvider`, `currentModelId`), in saved Chats, accounts, Angelo roles and the phone's defaults.
- **Local and hosted.** A local model reads the whole prompt on every cold start (about 280 tokens/s for a 27B model on this class of Mac), so a local Chat keeps the prompt near 3K tokens: `--no-skills` (Pi would otherwise list every skill in `~/.agents/skills`, 18K tokens on a typical machine), `localModelInstructions` in `events.cjs`, and MCP tools with `deferred` exposure, loaded through Pi's tool search. A hosted model gets Milagre's normal prompt, skills and MCP tools declared up front. Switching a Chat between the two restarts Pi on the same session. One Account, "This computer"; `addAccounts` is false.
- **Approvals.** Pi asks nothing on its own. Milagre writes a small extension into the profile (`pi-extension.cjs`) that sends every tool call except reads through Pi's extension UI as a `select`, which the session answers. Pi's tools are mapped to their Claude Code names, so cards and steps look the same, and Ask, Auto (edits in the Chat's folders run, commands through `command-risk.cjs`) and Full behave as on Kiro. Always allow in this Chat is kept in the session. The same extension registers the Chat's MCP servers (passed in `MILAGRE_PI_MCP`).
- **Context and spend.** The composer always shows the context meter on a local Chat (0% of the model's window before the first turn). Pi's own automatic compaction is switched on for every session, and Compact (and Milagre's automatic compaction) becomes Pi's `compact` command. After each turn `get_session_stats` gives the context used and the Pi session's cost in US dollars; the cost rides on `contextUsage.cost` and shows as "$0.42 spent" in the line under the composer, desktop and phone, once a paid model has cost something.
- **Metrics.** Pi reports tokens per model call but no timings, so `createTurnMetrics` in `pi-events.cjs` times them: prefill from a call's start to its first streamed event, generation from there to the call's end. The completed turn carries `metrics`, saved on the session's `contextUsage`; the line under the composer shows them for local models only.
- **Steering** works: a message sent mid-turn is Pi's `steer`, delivered before the next model call. Stop sends `clear_queue` and `abort`, and kills the process if it doesn't settle.
- **Helpers.** Commit text and handover briefs go through one `pi -p` call with no tools: the loaded local model (else the newest), else Pi's cheapest hosted model, and never another Milagre provider. A hosted Chat's title comes from the cheapest hosted model; a local Chat gets no generated title and keeps dictation uncleaned, so its words stay on the computer. Dictation in a hosted Chat is cleaned up like any other Chat's.
- No usage limits: Pi's usage row is always unavailable and hidden. Spend is per Chat, above.

## Accounts

An Account is a saved provider sign-in on one computer. Each provider has a computer default. A Project or Named Link can pick an Account per provider or inherit the default; an omitted assignment inherits dynamically, an explicit `default` pins the connected CLI profile. Desktop and paired phones manage these host-local selections through the daemon.

- **Profiles.** Added Accounts get private directories under the data directory's `accounts/`, selected per process with `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `GEMINI_HOME`. The provider CLI owns login, credentials and refresh. `accounts/accounts.json` holds only ids, names, defaults and assignments. Responses carry identity and status, never credentials or raw login output.
- **Sharing.** History directories are shared between profiles (Codex also shares its SQLite directory). Settings and instruction files are copied at creation; skills and plugins are shared. Changing a selection never writes over the terminal's own login.
- **Antigravity** has no terminal login to inherit, so its default is a Milagre-owned profile, `accounts/antigravity-default`, never `~/.gemini`. Every Antigravity process gets its profile as `GEMINI_HOME`, file token storage (so profiles never share a keychain entry), and no ambient `GEMINI_*`, `GOOGLE_*` or `BROWSER`. Nothing is ever written to `~/.gemini`. Signed-in means the profile holds `acp_token.json`, so checking starts no process.
- **Signed out.** When the Project's Account for the selected provider is signed out, or the provider isn't installed, a notice sits above the composer on desktop and phone (`providerSetup` in `@milagre/shared/providers`). Claude, Codex and Antigravity get Set up account (Settings › Accounts); Kiro, Grok and Pi sign in from a terminal, so the notice carries the host's command. Check again re-reads the status; the host only caches a ready result, so a terminal sign-in shows at once.
- **Sign-in** runs on the computer and opens its browser. For Antigravity, Milagre runs the agent's `authenticate`, checks the printed link is Google's OAuth page with a loopback redirect, and opens it itself; the agent's own browser launch is stubbed. No probe ever starts a sign-in. Accounts are added from a desktop, for this computer or a paired one; a phone can re-authenticate or cancel, but the callback finishes on the owning computer. Finishing sign-in doesn't change the selection.
- **Switching** replaces an idle provider process on its next turn, resuming the saved session. Running turns and active subagents keep their process and credentials. After a usage limit, switching closes the limited process even with background work, marks its subagents cancelled, and tells the next agent to check saved progress.
- **Routing.** Everything a Chat runs, helpers included (titles, Worktree names, handovers, Git text), uses the owning Project or Link's Account. Viewing another Project never changes routing.
- **Caches.** Model, status and usage caches are keyed by the effective Account, so a failed read never shows another Account's numbers, and usage never falls back to the default credentials.
- **Remove** takes a profile out of the chooser but leaves its directory and credentials, so an in-flight reply finishes and history stays. It is not revocation, and there is no sign-out. Removing the computer default falls back to the CLI account (Antigravity: its default profile). Explicit assignments keep the removed id and show it unavailable; new turns fail until the user picks another or restores inheritance, never a silent fallback.
- **Paired computers** manage another computer's Accounts the way a paired phone does: Settings › Accounts has a Computer menu on desktop and phone, and listing, adding, removing, sign-in (the link and code included), defaults and the usage-limit settings run on the owning computer, over the link. Sign-in still opens that computer's browser unless the provider offers a link and code. Switching a running Chat at its limit (`chat:limit-switch`) stays with the computer showing it. A confined demo phone sees no Accounts.

## Direct requests

A user can send `run on Codex model=gpt-6.2-sol effort=high: review this code` in any Project Chat, on desktop or phone.
The host recognizes the leading instruction before starting a turn, resolves the model from that provider's catalog,
and sends the work directly. `run a security review on Antigravity` also works. `run this on Codex` continues the
existing Chat's work through the normal provider handover. Ordinary mentions, quotes and code blocks do not select a provider.

The header accepts `model=` (an exact id or full name, quoted when it contains spaces), `effort=`, `fast=true|false`
and `ultracode=true|false`. Omitted model uses that provider's recommended model; omitted effort uses its reported
default. Unsupported models and options fail before starting work; no role or usage-based fallback substitutes another
provider. Permission mode and the Project's Account stay as selected in the Chat. To return, pick another provider in
the model picker or send another direct instruction. Stop, approvals and queued turns work as on ordinary sends.

The same instruction in the Angelo box bypasses routing, briefing, learning and task creation. Include
`project="Project name"` when more than one Project is registered. It opens a visible Chat on a new Worktree, using
the sending device's permission mode and the Project's Account. A Worktree failure is reported instead of falling
back to editing the Project folder. It runs on the computer receiving the request, without automatic placement.
The Chat and command interfaces also work while Angelo is off.

Agents use `chat_run` with `projectPath`, `prompt`, `provider`, and optional `model`, `effort`, `fastMode`, `ultracode`.
It uses Ask permissions and never changes the Project's Account. The owner CLI uses the same dispatcher:

```sh
milagre chat run --project-path /path/to/project --provider codex --model gpt-6.2-sol --effort high --prompt "Review the changes"
```

The owner command also accepts `permissionMode`. `agent models` lists available models and options. Supported targets
are Claude, Codex, Antigravity, Kiro, Grok and Pi. Analysis and shell commands are work for the selected provider;
this interface does not execute arbitrary program names as providers. Requests to an offline computer fail through
its normal transport and never move the work to another computer.
