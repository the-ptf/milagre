# Connectors

A Connector is an MCP server the host connects to once, by address or by the command that starts it, so every provider and Account uses one sign-in instead of each Account holding its own. The host keeps the tokens and calls the server; agents reach its tools through `milagre`. Nothing passes through the relay or a Milagre server.

## Sign-in

`connectors/index.cjs` drives the MCP SDK's OAuth client (`@modelcontextprotocol/sdk`, a direct dependency of `@milagre/core`):

- Discovery follows the server's protected-resource and authorization-server metadata.
- A server with dynamic client registration registers Milagre on first sign-in. A server without it (Slack) needs a client ID, and a secret when its app is confidential. Added or moved without one, the Connector goes to `needs-app` instead of failing, and its row asks for the app (Add app opens Edit with the preset's create-app link); saving signs in.
- The browser returns to `http://localhost:47616/connectors/callback`, served on `127.0.0.1` and `::1` only for the length of one sign-in. The port is fixed because Slack and other pre-registered apps match the redirect exactly. One sign-in runs at a time; a new one replaces the old.
- PKCE and a random `state` guard the exchange. Refreshes happen in the background; a refused refresh marks the Connector as needing sign-in and never opens a browser by itself.
- Sign out and Remove send the refresh token to the server's revocation endpoint when it has one.

Tokens, client secrets and registrations live in `<dataDir>/connectors/secrets/<id>.json`, owner-only, like Linear's. `connectors.json` holds names, addresses, client IDs and the per-Account off list. Status and list answers never include a token or secret.

## Command connectors

A command connector (`connectors:add` with `command`, `args`, `env`) runs on the computer as one process every Chat shares, started on first use in the home folder with the host's environment plus its own variables, and stopped after 10 idle minutes (`idleMs`). Its variables live with the secrets and only their names leave the host. The tool list it last answered is saved in `<dataDir>/connectors/tools/`, so a restarted host offers its tools without starting it; the first call starts it again. A command that exits on start reports its last stderr line as the problem. A server that keeps per-session state (a browser, a folder) shares it across Chats.

## Moving off Everywhere

When the host starts it moves every Everywhere MCP server with an address or a command into Connectors, with its headers or environment, and keeps it off for the Accounts it was off for. `connectors:moved` lists what moved until the user dismisses the note. A Connector with the same name and target is reused; a different one gets a name ending in 2. SSE servers stay Everywhere. `connectors:move` moves one by hand.

## Linear

Milagre's own Linear sign-in shows as a built-in Connector (id `linear`, reserved) while a workspace is signed in. Expand the row to change Available to for each workspace. An Account can use the `linear_*` tools when it has access to at least one workspace. The host checks access on every call and searches only the Account's workspaces when the tool needs to find an issue, team or file. The choices live in `connectors/builtin.json` and are kept when a workspace signs in again. A workspace without its own choices inherits the original Connector-wide defaults.

The expanded row also holds the settings for issue starts, Worktree issue links and Move issues to In Progress. Those features and Routines use the host's GraphQL sign-in. Add workspace and Sign out go through `linear:connect` and `linear:disconnect`. The Linear preset starts Milagre's own sign-in and links to the separate Linear MCP preset (`mcp.linear.app`).

## Email

Milagre's own Email connector (id `email`, reserved) lets agents read sign-in codes and links without a mail MCP whose session can lapse mid-task. It shows while at least one mailbox is connected, with each mailbox as its own Available to group, like a Linear workspace.

- A mailbox is an address, an app password and an IMAP server (`email:connect`). Gmail and Google Workspace don't offer a read-only mail scope without Google's paid security review, so Milagre signs in over IMAP instead of OAuth. The server defaults to the provider's (`guessImapHost` in `packages/shared/src/email.mjs`), else `imap.<domain>`, port 993 with TLS. Milagre signs in once before saving; a refused sign-in says to use an app password and nothing is saved.
- Each mailbox lives in `<dataDir>/email/mailboxes/<hash>.json`, owner-only, with its password. Lists and summaries carry the address, host and port, never the password.
- Agents get one tool, `email_recent`: the newest messages (default 3, at most 10) received in the last `withinMinutes` (default 10, at most 1440), optionally filtered by sender and subject, from the inbox and the `\Junk` folder of the mailboxes the Account may read. `waitSeconds` (at most 120) polls every 10 seconds for a message that hasn't arrived. Folders open with EXAMINE and bodies are fetched with `BODY.PEEK`, so nothing is marked read. Bodies are plain text (HTML converted, links kept), cut at 4,000 characters and fenced in `<untrusted-data>`.
- `imapflow` and `mailparser` load on the first read, not at host start.
- **Configure for me** (in Add mailbox on desktop, Set up email in the phone's Connectors) opens a Chat without a Project with `emailSetupPrompt` ready to send. Its agent opens the provider's app password page in the user's signed-in browser (computer use when on, else the Browser panel), creates an app password named Milagre, asks for it with `request_secret` and calls `email_connect`. `email_connect` is offered to every Chat; it takes the address and the `request_secret` file, never a password, refuses any file outside `<dataDir>/chat-secrets` (so an agent can't send another file to a mail server) and deletes the file once the mailbox is saved. It follows the Chat's permission mode.
- `email:disconnect` forgets one mailbox; Remove on the row (`connectors:remove email`) forgets all of them. Adding a mailbox carries a password, so it runs only on the computer, like `connectors:add`; the phone and paired desktops list mailboxes, change Available to and forget them.

## Catalog

Services already ship MCP servers, so new ones join as presets in `CONNECTOR_PRESETS` (`packages/shared/src/connector-catalog.ts`), not as built-ins. Each preset has a category (Built in, Team, Developer, Observability, Search and web, Business, Design, Email) and one way to sign in:

- `browser`: OAuth with dynamic client registration. A server joins only after Milagre's own sign-in code registers against it and its authorize page accepts the loopback callback; run that check again when adding one. Presets with `regions` (Datadog, Axiom, Honeycomb, PagerDuty) pick their address from a region switch, and `connectorPreset` finds a saved connector by any region's address.
- `token`: a bearer header (Render, Terraform, GitHub).
- `app`: the server takes no dynamic registration, so the user creates an OAuth app with the redirect URL the form shows (Slack, Gmail, Asana, HubSpot, Box, PagerDuty). `appRedirect: false` hides the redirect URL when the app doesn't need it pasted (Slack's manifest carries it; Google desktop clients take any loopback one).
- `command`: a local stdio server with its environment (Email MCP server, Microsoft 365 mail). `fixedEnv` holds settings Milagre forces, such as the Email MCP server's read-only mode and clipboard copy off. A saved command connector matches its preset by package name.
- `email`: Milagre's own IMAP connector, above.

Icons are simple-icons paths (CC0); a preset without one draws its first letter. Servers that only allowlisted clients can use (Figma, Microsoft 365's hosted server) and ones with 15-minute tokens (Plaid) stay out.

## Settings

Settings › Connectors (the `mcp` section) is one page with a **Connectors | MCP servers** switch, on desktop and phone.

- **Connectors** lists each Connector with its address or command, reach ("All accounts", "By workspace") and state, under a note when one needs you to sign in. A row opens a drawer (a page on the phone) with what it needs (Sign in, Add app, Retry), Email's mailboxes or Linear's settings, **Agents that can use it** (one checkbox per provider Account, per mailbox or workspace), the tool prefix, and Edit, Sign in again, Sign out and Remove. Edit changes the name, the OAuth app, headers, or a command's arguments and environment; secrets show masked and stay as they are unless retyped. The address can't change: add a new connector.
- **Add connector** is a gallery: a category rail, search, Built into Milagre first, tiles marked Added and labelled with how they sign in, and Custom (an address with optional headers or OAuth app, or a command). Picking a tile shows its setup in place.
- **MCP servers** is read-only: the servers each Account's own config, Projects, plugins and claude.ai load, with their per-Account checkboxes and sign-in. New servers go in Connectors. The daemon keeps `mcp:save`, `mcp:saveUrl` and `mcp:remove` for the CLI and older apps.
- The phone lists Connectors, opens each on its own page (Available to, Sign out, Remove, Email's mailboxes) and browses the same catalog. Email sets itself up through Configure for me; the rest say to finish on the computer, because the browser returns to its loopback callback.

## Who can do what

| Operation                                                                    | Desktop on this computer, CLI | Phone, paired desktop        |
| ---------------------------------------------------------------------------- | ----------------------------- | ---------------------------- |
| `connectors:add`, `connectors:update` (can carry a client secret)            | yes                           | no                           |
| `email:connect` (carries an app password)                                    | yes                           | no                           |
| `connectors:sign-in`, `connectors:cancel-sign-in` (browser on this computer) | yes                           | no                           |
| `connectors:call` (runs a tool directly)                                     | yes                           | no                           |
| `connectors:list`, `check`, `tools`, `access`, `sign-out`, `remove`          | yes                           | yes; a demo phone only lists |
| `email:disconnect`                                                           | yes                           | yes; a demo phone only lists |

A paired computer's Settings page on another desktop lists its Connectors in the same rows, through that computer's bridge: Available to (with that computer's Accounts), Sign out and Remove work from there; Add, Edit and sign-in say to use that computer, and Linear's own settings stay on it. An older computer without Connectors shows a line asking to update it.

The CLI gets every operation from the command contracts. Use `milagre connectors access --id linear --workspace urbis --provider codex --account-id ID --on false` to change access to one Linear workspace. Pass the workspace's URL key. Omit `--workspace` to change access across all Linear workspaces and update the default for future connections.

## How agents see them

A Chat gets the Connectors its provider Account may use: all of them unless the Account is in a Connector's off list. The session's provider and Account pick the list when the session starts (`linkedFor(chatId, { provider, accountId })`), and the HTTP `milagre` endpoint reads the running session's for later `tools/list` calls. A Chat whose agent isn't running gets none.

- **Claude** gets one in-process server per Connector, named by its id, so tools read `mcp__slack_company_a__<tool>`. Claude Code defers these behind its tool search, and the `milagre` server's tools too, except the few in `ALWAYS_LOADED` (`agents/claude-tool-loading.cjs`), which the system prompt makes the agent call before it would search: the task list, the phase and secrets. Each entry says why; `claude-tool-loading.test.cjs` caps their descriptions and schemas at about 5K tokens, since every Claude prompt carries them (loading all ~115 `milagre` tools cost about 55K tokens per fresh Chat). `SEARCH_HINTS` adds a few words to tools whose names don't say what they're for; Claude Code shows them in its deferred tool list, so keep them short. A user's `ENABLE_TOOL_SEARCH=auto` becomes `true`, because auto mode on a 1M-window model can load every schema. Advisors and side questions have no ToolSearch (`tools: []`), so they keep their read-only tools loaded. Claude's tool list is fixed when its session starts: a Connector added later shows up in a running Chat's next session.
- **Codex, Antigravity, Kiro and Pi** see the tools inside `milagre` as `<id>__<tool>`, re-read on every `tools/list`.
- A tool the server marks `readOnlyHint` runs without approval. Every other tool follows the Chat's permission mode, like any `milagre` tool that changes something.
- `connectors/tools.cjs` turns the server's JSON Schema into the zod shape every `milagre` tool uses (`z.fromJSONSchema`); a schema zod can't read becomes one `arguments` object. Results keep text and images; resources become text, and an error result fails the call.
- Every tool result, a Connector's or Milagre's own, passes through `runTool` (`command-dispatcher.cjs`). One over 50,000 characters (`tool-result-limit.cjs`) is saved whole to `milagre-tool-results` in the temp folder, kept a day, and the agent gets its start and the file's path; agents read that folder without a card, like the bundled skills. The list tools return the newest items and a count of the rest, so their usual answers stay under the cap.
- Only Connectors that answered a tool list this run are offered. The host checks every Connector when it starts.
- Outside MCP clients (Settings › Milagre MCP) get Connectors only through a `connectors` grant chosen per client, and the per-Account Available to doesn't apply to them. See [local-mcp.md](local-mcp.md).

## Documents

A Document is a Notion page or database attached by URL to one Chat or one Named Link (see [GLOSSARY](../GLOSSARY.md)). Notion is the only service so far, but the record is generic (`connectorId`, `url`, `title`, `note`, `access`) so another Connector can follow. The attach step is the only place that knows Notion: it takes `notion.so` and `notion.site` URLs (without `www.`, query or fragment, so one page is one Document) and asks the Notion Connector's `notion-fetch` tool for the title.

- **Storage.** `<dataDir>/chat-documents.json`, keyed by Chat id or by the Named Link's scope key. A Chat in a Named Link sees its own list plus the link's; the same URL in both is one reference and the Chat's note wins. At most 20 per Chat and per Named Link. A fork copies the list; deleting a Chat drops it; a Subchat starts empty.
- **Titles.** Resolved when attaching and refreshed when the list is opened, at most once an hour per Document. A page the Connector can't open is kept with `access: false` and shown by URL, so sharing it with the Notion integration later needs no reattach.
- **The agent never gets the content.** It gets one `<chat_documents>` block after the user's message (title, URL, Connector, the user's note, a no-access flag) and reads the page itself through the Connector's tools. The block says the content and notes are data, and its tag is neutralised in titles and notes like the other Milagre blocks. Reading a page costs tokens once and stays in context until compaction; the block costs about 40 tokens per Document.
- **When it is sent.** Only on the first turn that has Documents, when the list changes (including emptying it, which says to ignore the earlier list) and after the provider session restarts (account switch; the in-memory record also resets with the daemon). A Document whose Connector is off for the Chat's Account is sent flagged `no access`.
- **Who changes it.** Users on desktop and phone (Chat and Named Link), the agent for its own Chat only (`chat_documents`, `chat_document_attach`, `chat_document_detach`, no approval) and the CLI (`milagre chat-documents list|attach|detach|set-note`, from the command contracts). A Named Link's list is never edited by an agent. Attaching or detaching on a Chat leaves a line in its transcript (`context.kind: "documents"`).
- **The pill.** The composer's Documents pill shows only when the Chat has at least one Document. With none, desktop opens the list from the command palette (the pill shows while it is open) and both platforms offer Attach as Document when a Notion link is pasted into the composer. Desktop refetches the count when a `documents` transcript line arrives; the phone polls.
- **Where.** A Document's Connector is the one on the Project's computer, so every action runs on that computer's daemon and needs it online; the phone and a paired desktop show the list but can't change it while it's offline.

## Ids and tool names

The id comes from the name when the Connector is added (`Slack company A` becomes `slack_company_a`, at most 16 characters) and never changes on rename, because agents see it in tool names. Names longer than Claude's 64-character limit, prefix included, are cut and end in a short hash.

## Gmail

Google's Gmail MCP server (`https://gmailmcp.googleapis.com/mcp/v1`) takes no dynamic registration and only clients marked **Use this client for an AI-powered agent**. A shared Milagre client would need Google's paid security review for the read scopes, so each user makes their own on Google's personal-mode page (the preset's link opens it with a Desktop app client and the agent box ticked). A Desktop client accepts Milagre's loopback callback without registering it. This is separate from the built-in Email connector: Gmail through Google adds sending, drafts and labels and needs no app password; Email keeps working for every IMAP provider.

Three Google quirks live in `connectors/google.cjs` and `index.cjs`:

- The server's resource metadata lists every scope that would do, full mail access included, and the MCP SDK asks for all of them. Sign-in asks for the four the setup guide names instead (`gmail.readonly`, `gmail.compose`, `gmail.modify`, `gmail.settings.basic`).
- Google returns a refresh token for web clients only with `access_type=offline`, and on a repeat consent only with `prompt=consent`, so both go on every `accounts.google.com` authorize URL.
- The server answers `initialize` and `tools/list` without a token and refuses only tool calls. A connector with its own OAuth app and no tokens stays `needs-sign-in` and isn't offered to agents until it signs in.

## Slack

Slack's MCP server refuses dynamic registration and only serves internal (single-workspace) apps and Slack Marketplace apps. Until Milagre's own app is listed, each workspace needs an internal Slack app. The Slack preset opens Slack's create-app page with `SLACK_APP_MANIFEST` (`packages/shared/src/connectors.ts`): the callback above, PKCE, rotating tokens, the user scopes the server lists at `https://mcp.slack.com/.well-known/oauth-protected-resource`, and `settings.is_mcp_enabled`. An app made without that key signs in but every call fails with "App is not enabled for Slack MCP server access" until **Agents › Slack Model Context Protocol (MCP) Server** is turned on. Its client ID and secret go into the Connector.
