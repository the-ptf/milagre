# Secrets

Named secrets a person saves once on a computer and agents use without the value passing through a prompt (issue #1239). `request_secret` stays for one-off asks: a file that lives 24 hours.

## What it protects

Distribution and hygiene, not a boundary against the agent. Keys leave hand-made files and stay out of prompts, Git, transcripts, the phone and bug reports, and every use is logged. An agent that can use a secret can print it, and the provider CLI reads that output before Milagre redacts it; same-user processes can read a running command's environment. On a headless computer the master key file sits on the same disk as the vault.

## Who can see a value

Only this computer and the person. Milagre's operator (the relay, share pages, push, the site) never gets one:

- **Phone to computer.** A value typed on the phone travels inside the end-to-end channel (`relay-crypto.mjs`); the relay, LAN and Tailscale carry only ciphertext. A Cloudflare tunnel or another HTTPS proxy ends TLS before the bridge and could read it, so the daemon's encrypted channel stamps each request it forwards (`sealed-channel.cjs`) and the daemon's bridge refuses `secrets:set` and secret answers without that mark. The phone shows why; the person types the value on the computer or connects through the relay. Off the sealed channel the bridge also leaves secret questions (Milagre's and providers' masked ones) out of `/snapshot`, `/runs`, `/chat-lists`, `/inbox` and the `chat:runs` and `chat:inbox` replies (`forChannel`), so an older phone that doesn't check the channel never shows a card it could answer through the proxy.
- **Push.** A secret request's notification says only that a secret is wanted (`attentionNotice`), never its name or the command, since it leaves through Expo, Apple and Google.
- **The phone** gets names and notes, never a value or its last four characters.
- **Model providers** (Anthropic, OpenAI) see whatever an agent prints, before Milagre redacts it. On-demand delivery keeps values out of the agent's context unless the command prints them.

## Storage

`<dataDir>/secrets-vault.json`, AES-256-GCM with the computer vault's master key (`masterKey()` in `apps/daemon/src/computer-vault.cjs`: OS keychain on desktop, the `setup-key` file headless) and its own AAD. Locked until that key loads: lists and sets refuse, agents start without secrets, redaction has nothing to match. Values are write-only to every client; `secrets:list` returns summaries with a last-4 hint for values of 12+ characters.

Names are environment variable names. `secretNameProblem` (`@milagre/shared/secrets`) refuses variables that change how programs, Git, proxies or agents run (`PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `GIT_*`, `SSH_*`, provider prefixes, `*_BASE_URL`), so a pushed or imported secret can't take over a command. Sync (PR 3) must check names on receive too.

Every change bumps `version` and records `changedOn`; a delete leaves a versioned tombstone. Sync between computers resolves by version, not by clock.

## Who gets what

A secret is scoped to Project origins (`originId`, so SSH and HTTPS remotes match on every computer) or `all`. The origin is read from Git on every check, not from the Project list's cache, so a checkout pointed at another remote stops getting the old one's secrets at once. Link Chats and Project-less Chats have no origin and only get `all`.

Unattended turns (hidden Routine and Orchestrator Chats, Heartbeat turns, babysit and wake turns: `isUnattended` in `runtime/secrets-wiring.cjs`) get only secrets with `unattended: true`. They read untrusted text with network access, so that is the person's choice per secret.

## Delivery

- **On demand** (default). Each agent's PATH starts with `<dataDir>/secrets-bin`, holding a `milagre-secrets` shim that runs `secrets-run.cjs` with the host's own Node or Electron. `MILAGRE_SECRETS_URL` carries a per-Chat token for `/secrets/<token>` on the local MCP loopback server. `milagre-secrets run --with A,B -- cmd` asks the host, which checks scope and unattended, logs the use and returns the values; the command alone gets them, file secrets as a temporary 0600 file removed on exit. A missing name, or more than 50, refuses the whole command. Each file secret gets its own temporary folder. The command runs without a shell (on Windows a `.cmd` needs `cmd /c`), so its arguments reach it as the agent wrote them. The token ties a call to its Chat's scope; it isn't a defence against a same-user process. Retiring the Chat (archive, delete, Worktree removal) revokes it, and an archived Chat's token is refused even before that.
- **Ambient** (per-secret opt-in, text only). Added to the agent's environment when its session starts, so MCP servers, hooks and every child see it. `MILAGRE_SECRETS_AMBIENT` fingerprints which ambient secrets (name and version) the turn may hold; when it differs from the running session's, the session manager starts a fresh process that resumes the Chat. That is how a replaced value arrives, and how a Heartbeat or Routine turn never inherits a session holding secrets it may not use. A session busy with background work keeps its process, as for any other restart.

Agents learn names from `secrets_list` (names, kinds, notes; never values), pointed to by one line in the system prompt.

## Sharing between computers

Off until the person turns it on per paired computer (Settings › Secrets › Share with; `secrets:share`, kept in `secrets-sharing.json`). `secrets-sync.cjs` then pushes over the end-to-end computer link: it asks the other computer for a digest (names, versions, who changed them, never values), sends what it lacks or holds older in batches of 20 (`secrets:push`), and does it again on every change and whenever that computer comes online.

- **Settings** shows one checkbox per paired computer under Share with, on desktop and on the phone (`secrets:sharing` and `secrets:share` carry no values, so the phone may call them). A secret another computer changed last says "Changed on <name>": `changedOn` is the name paired computers know that computer by.
- **Push only.** Paired computers may call `secrets:digest`, `secrets:push` and `secrets:forget-from` and no other `secrets:` method, so none can read a value back.
- **Never passed on.** A computer sends only its own secrets. One it received keeps `from` and stays there, so if A shares with B and B with C, A's secrets never reach C, and turning A's sharing off reaches every copy. Editing a received secret makes it that computer's own.
- **Who sent it** is the sending computer's paired key, which the computer link authenticated (`peerKey` on the connection context, set in `phone-channels.cjs`), never a name in the request. A push or removal without one is refused, and renaming a computer doesn't strand its copies.
- **Conflicts.** The higher version wins, then the higher computer name, the same on every computer. A deleted secret travels as a tombstone with its version to every computer shared with, also one that never had it, so no stale copy comes back.
- **Received entries** pass the checks a saved secret passes: reserved names, malformed records, values over 64 KB, bad file names and anything past the 500-secret limit are dropped, and a file secret is never ambient.
- **Turning sharing off** asks that computer to drop what came from here (no tombstones, so sharing again restores it). A push already running checks before each batch and stops, then the removal runs. While the computer is offline or the removal fails, it waits (`pendingRemoval`) and is tried again every minute and on reconnect until it succeeds.
- **Orchestrator placement** sends a task to another computer only if it holds every unattended secret the task's Project needs, in reach of that Project there: `orchestrator:capacity` lists each unattended secret's name and Projects, and `secretsReaching` checks them against the task's origin.

## Browser logins

A login is a secret of kind `login`: a password, plus the site (`login.origin`, https or http on this computer) and the username it signs in with. It is never ambient and never handed to `milagre-secrets run`; the only way out is the Browser panel.

- **Filling.** `browser_fill` takes `login: { name, field: "username" | "password" }` in place of `text`, on a Browser panel page only (the browser record itself is the panel, `panel: true` from `devtools()`; discovery drops any CDP browser that names itself `panel-…`, and panel browsers are looked up first): the panel denies every popup (`browser-guests.cjs`), so no same-origin window with an opener can read the field, which an attached or agent-started Chrome can't promise. The host resolves the login through `vault.login` (the Chat's reach and unattended rules apply, and the use is logged with delivery `browser`). `browser-login-fill.cjs` then finds the field's frame, and in Milagre's isolated world there (`Page.createIsolatedWorld`, where page scripts can't replace a prototype or getter) one call checks and fills:
  - every frame from the field up to the top has the login's effective origin (`window.origin`, so a sandboxed frame is `null`; a cross-origin parent reads as unknown);
  - the form doesn't send its fields in the address (`method` or a button's `formmethod` of `get`) or to another origin (`action` or `formaction`);
  - a password goes only into a password input, a username into a text, email or tel one.
    The value arrives as a CDP argument, never in page script, and is set on that same element with the native setter, then `input` and `change` fire. Nothing is typed into whatever holds focus, so neither a focus change nor the desktop panel's own typing path (`browser-panel-input.cjs`, which runs page script) can carry it. The tool returns only that the field was filled.
- **The agent's script and a filled login never share a page load.** The rule is kept per document (the tab and its top frame's loader, in `createLoginGuard`), so a debugger reconnect doesn't forget it, and nothing is evicted: there is one entry per document, not per call. A tab runs a login fill or the agent's script, never both at once, and a script also marks the document it ended on, so a navigation during it can't put a login under its code; if that document can't be read, the tab takes no login at all. The agent's script runs bound to the main-world context of the document the guard checked (`uniqueContextId`, which Chromium never reuses across renderer processes; without one the script doesn't run; after confirming in that context that it holds the frame's current document, with the document read again around the check), so a navigation makes the call fail instead of landing in another document. A fill also stamps the top document (`data-milagre-login`), and every `browser_evaluate` script starts with a statement that throws in a stamped document, so a back/forward restore between the check and the call still refuses in the document the script actually runs in. `browser_fill` with a login holds the document from its first step (a count of fills in progress, so one that fails can't free a document another filled), and a fill whose outcome is unknown (a CDP timeout after the value may have been set) counts as filled and refuses on a page where `browser_evaluate` ran since the top frame last loaded, and `browser_evaluate` refuses on a page with a filled login until it loads another document. So script the agent wrote can't watch the field, before or after. The site's own scripts see the value, as with any password manager; a password of 8 characters or more is also redacted from every tool result, and a shorter one isn't.
- **Forms.** A form whose method is a GET without saying so (no `method`, or an invalid one) gets `method="post"` before the fill, so a native submit never puts the password in an address, its history or the agent's view of it. Every submitter of the form counts, image buttons and ones attached with `form="…"` included, and one whose `formmethod` means GET refuses. Submitters are found from the form's own root (a shadow root included), and every form, element and document property is read through its native getter, so a control named `method` or an element named `querySelectorAll` can't change the answer.
- **Naming.** `loginName(origin, username)` in `@milagre/shared/secrets` gives `LOGIN_<SITE>_<hash>`, so each site and username pair has one name and importing again replaces it.
- **Importing.** `secrets:import-logins` takes the absolute path of a CSV export from Chrome, Arc, Edge, Safari, Firefox, 1Password or Bitwarden (5 MB at most; columns found by header, one-time-code columns ignored). A file with an unclosed quote or no url and password columns is refused; rows without a web address, a password or https are reported by line. With `remove` (on by default in the desktop dialog) the export is deleted only when every row was saved; if any row was skipped or failed, it stays so nothing is lost. Skipped rows name the line they start on. A name already holding another site's or username's login is never overwritten, locally or by sync. The phone can't import, since it can't make the host read one of its files.
- **Agents** see logins in `secrets_list` with their site, never the username or password. A login has no hint, and update, load and sync keep it out of the environment.

### Save login

When the person signs in on a Browser panel page themselves, the panel offers to save the login (a card under the address bar, desktop only).

- **What's captured:** a sandboxed preload (`browser-guest-preload.cjs`) runs in each panel page's isolated world, in the top frame only; a report that doesn't come from the page's main frame is ignored. On a trusted submit, click or Enter, it sends the site, username and password over IPC to the main process. The page can't reach that script or its channel.
- **Every frame is watched:** the preload runs in every frame of a panel page (`nodeIntegrationInSubFrames`; the sandbox keeps Node out), and reads typing through `composedPath()`, so a password field in a same-origin iframe or an open shadow root counts. Only the top frame offers Save login. A sign-in form that would send a password by GET, in the address and so to every agent, is switched to POST on submit, as the fill does. A page script calling `form.submit()` skips the submit event and isn't covered.
- **A password on a page stays out of agents' reach:** from the first trusted keystroke in a password field, or Milagre's own saved-login fill, until the page's top frame loads another document, `browser-page-guard.cjs` checks every CDP command and event for that page, from Milagre's tools and any raw CDP client alike:
  - refused: running code (`Runtime.*` past enable, `Debugger.*`, `Page.addScriptToEvaluateOnNewDocument`, whose `runImmediately` runs in the current document, a `javascript:` navigation), swapping or redirecting a response the page loads (`Fetch.fulfillRequest`, `Fetch.continueRequest` with a new URL or body, legacy interception), reading response bodies through interception, heap snapshots, MHTML snapshots, and DOM reads other than boxes, since a page can mirror the password in a `value` attribute (React does);
  - DOM events are dropped, and a request sent meanwhile (the sign-in itself) reaches the agent without its body; `Network.getRequestPostData` stays refused for it after the page moves on (past 5,000 such requests, for every request of that page);
  - while the password shows as text anywhere in a frame that had it (a "Show password" button, or its value copied into another field or text), screenshots, screencast frames (a gray frame takes their place), PDFs, layer snapshots, tracing and the accessibility tree stop. Each frame's preload reports changes, and a screenshot or accessibility read first asks those frames and waits for every answer (500 ms; silence counts as shown), so a click on Show right before it can't slip through;
  - always, on every page: `DOMSnapshot.*` is refused (it carries every field's value) and a `value` attribute change never goes out.

  The accessibility tree shows the field as bullets, so `browser_snapshot` keeps working; it reads the title and address from the navigation history, not page script.

- **Code an agent left on the page:** the guard can't stop a listener an agent's script installed before the person typed. When the person starts typing a password on a page an agent ran code in since it loaded (anything but typing, clicks and plain interception; a swapped response counts), or in a tab with a script that runs on every document, the panel warns them to reload or to open a new tab first; the person chose a warning over blocking the field. A service worker an agent registered on a site outlives both; Sign out in Settings › Browser clears it.
- **Checks before an offer:**
  - the reported site must be the page's own origin as the main process sees it, https or http on this computer;
  - the site isn't on the person's "Never for this site" list (`browser-save-login-never.json`);
  - the vault doesn't already hold that exact login (`secrets:login-check` answers only whether a login exists for that site and username; it never takes a password, so no command can test a guess).
- **The password stays in the main process,** under a random token for 5 minutes. The window gets the site and the username. Save calls `secrets:save-login`: a new login is saved for All Projects (or the Chat's Project), and for a known site and username the card says Update and keeps the saved login's options. A password the person dismissed or saved isn't offered again while the app runs. The offer is bound to the page's document: one that moved on, or that an agent touched, while the vault answered offers nothing.
- **Agents can't reach it:** these channels are registered on the window's own `ipcMain`, not as desktop commands, so `milagre desktop` can't call them. A test checks the generated contracts.

## Imported sign-ins

Settings › Browser › Imported sign-ins brings cookies for sites the person picks from a browser on this computer into the Browser panel's own session (`persist:milagre-browser`), so agents can use those sessions there. It never imports a whole profile, at most 50 sites at a time, and nothing syncs.

- **Sources:**
  - **Safari** reads `Cookies.binarycookies`, which needs Full Disk Access for Milagre; the dialog links to the right System Settings pane.
  - **Chrome, Arc, Brave, Edge, Vivaldi and Chromium on macOS** read a copy of the profile's SQLite cookie database. Values are decrypted with the browser's Safe Storage key from the Keychain, which macOS asks the person to allow. It's asked only when importing, never when listing sites.
  - **Firefox** reads `cookies.sqlite`, which isn't encrypted.
  - Chromium browsers on Windows and Linux aren't supported yet.
- **Where it runs:** all in the desktop main process (`browser-session-import.cjs`). Listing returns sites and cookie counts, never values, and values go straight into the panel's session.
- **Person-only:** reading a browser and importing are window-only channels, like Save login. Only the list of imported sites (site, source, time) is a desktop command, which `browser:sign-ins` passes on so the phone can show it read-only.
- **Agents can read what was imported:** an agent using these sessions can also read a cookie a site's own scripts can read, and the Browser panel's debugger traffic carries cookie headers. The owner chose this over refusing agent scripts on imported sites, so import only the sites agents should be able to act as you on. Saved logins stay unreadable (above).
- **Undoing it:** Sign out per site removes that site's cookies from the panel's session and forgets it; Settings › Browser › Sign out still clears everything.

## Use log

`<dataDir>/secrets-log.jsonl`, 0600: time, names, Chat, computer, the program's file name only, sent apart from its arguments (they arrive expanded and may hold a credential), delivery. Kept 30 days. Ambient secrets are logged once per Chat per host run.

## Redaction

Provider events are redacted where they enter the host (`send` in `runtime.cjs` through `secrets-stream.cjs`, before `ChatHost.receive`), so storage, the phone, Delegation reports and shares see `[secret NAME]`. It matches values of 8+ characters, each line of a file secret, their base64 and every Chat's secrets token. Streamed text and step output arrive in 50 ms chunks, so the end of a chunk that could begin a secret waits for that stream's next chunk; pauses and other events don't release it. A tail held when a new message starts moves into that message, since the run's text joins them. When the stream ends (its step completes, the turn ends) a held tail of 8+ characters is masked as `[secret]` and a shorter one shows as is. Values stay in the matcher for 24 hours after they are replaced or deleted, since a running command may still print the old one; tokens are matched while their Chat lives. Bug reports add every value as a known token. Not covered: a person's own typed messages, the Terminal panel, screenshots, advisor result delivery and subagent recovery read from provider files.

## Commands and Settings

`secrets:status`, `secrets:list`, `secrets:set` (`value`, or `file`: an absolute path the host reads, 64 KB at most), `secrets:update` (scope, delivery, ask-each-use, unattended and note, never the value), `secrets:import` (a `.env` file; reserved and empty names are skipped and reported), `secrets:import-logins` (a browser's passwords CSV), `secrets:delete`, `secrets:log`. The CLI exposes them as `milagre secrets <action>`; pass values with `--input -` on stdin, never on the command line.

- **Desktop:** Settings › Secrets (Agents group, after Connectors; palette "Open Secrets" and "Add secret") calls them through the preload bridge (`window.milagre.secrets`, local only), so their contracts are generated from it. A file secret or `.env` import is picked with a file input and sent as its absolute path.
- **Phone:** Settings › Agents on the computer › Secrets. Its allowlist has every method but `secrets:import`; `mobile-routes.cjs` refuses `secrets:set` with a `file` (the phone can't make the host read one of its files), and drops every `hint`. File secrets show but are replaced on the computer.
- **Paired computers** can't call any `secrets:` method but the three sharing ones above.

## Asking the person

- **Ask each use** (per secret): before `milagre-secrets run` hands it over, the Chat shows an Allow / Deny question naming the secrets and the command (`approveUse` in `chat-secrets.cjs`). No answer in five minutes, a dismiss or an ended turn is Deny. Its request id carries the secret prefix, so no agent, Subchat escalation or Orchestrator autopilot can answer it. The vault hands the values over only if each is still the revision (version and the computer that changed it) the question named, checked in the same write that delivers them; otherwise the command gets a 409 and runs again.
- **Save as:** `request_secret` takes an optional `name`. The card then offers This Project (when the Chat's Project has an origin), All Projects or Don't save, and says when it replaces a saved secret; the answer carries `save`. Replacing checks the revision the card showed and keeps that secret's delivery, ask-each-use, unattended and note, in the one vault write that saves it. When it's saved, no one-off file is written: the agent is told to use the saved name. If the value can't be stored, the request stays open so the person can send it again. Otherwise the one-off file lives 24 hours in `chat-secrets/`, which is excluded from Time Machine, and its value is redacted for those 24 hours.
