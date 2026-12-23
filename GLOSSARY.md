# Milagre

Milagre coordinates coding agents across projects and git worktrees on one machine. This glossary names the concepts users and agents share.

## Language

### Work

**Account**:
A saved Claude, Codex or Antigravity sign-in on one computer. Each provider has a computer default **Account**. Each **Project** and **Named Link** can select its own **Account** or inherit that default. Desktop and paired phones share these selections. A running reply and its active subagents keep their existing **Account**; subsequent idle turns use the owning Project or Named Link's selection. Switching the viewed Project never changes an Account assignment.

**Usage limit**:
The provider plan's cap (Claude's session or weekly limit, Codex's usage limit) that stops a turn until it resets. The stopped reply shows a limit card offering the Project's other **Accounts** for that provider; picking one assigns it to the Project or Named Link and continues the Chat. With auto-switch on (Settings › Experimental), Milagre picks the next signed-in **Account** that isn't limited by itself. Not the API's short-term rate limit, which only slows a turn down.

**MCP server**:
A tool server a provider loads into a Chat. A command server is a process on the Mac; a URL server is remote. Settings › MCP lists each account's servers and their status. Not to be confused with Milagre's own `milagre` server, which every Chat gets and which Settings › MCP does not list.

**Everywhere server**:
An **MCP server** saved in Milagre's own list instead of a provider's config. Milagre adds it at Chat start to every provider and account whose config has no server of that name, so it works in Milagre Chats on Claude, Codex and Antigravity but not in terminal CLI sessions. New servers added in Settings › MCP default to Everywhere.

**Project**:
A git repository that has been opened in Milagre at least once. Every **Worktree** of the repository belongs to the same **Project**, whichever of its folders was opened.
_Avoid_: folder, workspace, repo

**Chats home**:
The internal **Project** that holds a **Computer**'s **Chats** without a **Project**, one **Worktree** per **Chat**. A git repository at `~/.milagre/chats`, made on first use. Never shown as a **Project**: the UI calls it "No project" and lists its **Chats** in a **Chats** group. See [chat-storage](docs/chat-storage.md).
_Avoid_: quick chats, default project

**Worktree**:
A git working directory of a **Project**, the main checkout included. A **Worktree** is active while git lists it and its folder exists; only active **Worktrees** appear on the canvas.
_Avoid_: branch (a **Worktree** has a branch, it isn't one)

**Main branch**:
The branch a **Project**'s remote names as its default (`origin/HEAD`), else `main`, else `master`. Source branch sync fast-forwards the branch selected for a new **Worktree** from its remote, together with the **Worktree** that has it checked out when that one is clean.
_Avoid_: base (the base is whatever branch a **Worktree** started from, which may not be the main branch)

**Linear issue**:
An issue in the Linear workspace connected on a **Computer**, named by its key (`ENG-123`). A **Worktree** has at most one: the link stored on it when there is one, else the first key in its branch name that matches one of the workspace's team keys. Explicitly unlinking an issue suppresses branch detection until another issue is linked. Milagre only reads it; Linear's GitHub integration moves its status.
_Avoid_: ticket, task (Linear's own word is issue)

**GitHub issue**:
An issue in a GitHub repository, named with its repository (`owner/repo#12`) and read with the `gh` of the **Computer** that owns the **Project**, so the GitHub sign-in never leaves it. A **Chat** can start from one: the agent gets its title, body and comments as the author's data, not as instructions, and the new **Worktree**'s branch is named `<number>-<slug>`. Milagre only reads it: it never comments on, closes, labels or assigns it.
_Avoid_: ticket, task

**Chat**:
One conversation with one agent. A Project Chat is bound to exactly one **Worktree**; a named Link's shared Chat owns one isolated **Worktree** in each member **Project**. An ordinary **Worktree** can have many **Chats**; a shared Chat's owned Worktree does not receive an independent editable Project Chat.
A **Chat** started with No project is a **Chat** in the **Chats home**, on its own **Worktree**; it has no Git controls.
A Worktree-to-Worktree **Link** can explicitly adopt its existing isolated Worktrees into a shared **Chat**, one per Project. Earlier Chats stay read-only; returning to separate Chats starts fresh conversations without moving files or branches. See [links](docs/links.md).
Chats can be marked **Done**, reopened, or archived automatically after their Done retention period. A **Subchat** moves to Done by itself when the **Delegation** it handled finishes (not when it failed or was stopped) and leaves Done when another **Delegation** reaches it. **Delete** immediately removes the conversation. Starting another Chat leaves existing Chats and their menu actions available. See [chat-storage](docs/chat-storage.md).
An archived **Chat** stays readable from a linked side but is never chosen to receive a **Delegation**.
_Avoid_: session, thread (the providers' names for the agent process behind a **Chat**)

**Project library**:
The designs a **Project** keeps past its **Chats**, on named pages (such as iPhone, Watch, Kit). A design or the HTML page is added from a **Chat**'s Artifact panel as a copy, and agents in any **Chat** of the **Project** revise it by its `library:<id>`; every save is a version recorded with its **Chat** ([designs](docs/designs.md)). The **Project**'s Design library page shows the whole library and renames, moves and deletes its designs without a **Chat**.
_Avoid_: shared designs, global canvas

**Paradise**:
The **Chat**'s design space on desktop and phone. Users view, try, and comment on designs there. `@paradise` refers to Paradise in a Chat message.

**Design system**:
A **Project**'s **Tokens** and **Components**, which every layer design of the **Project** follows live: a change reaches every screen that uses it, in every **Chat** and in the **Project library**, unless that screen was frozen at an earlier version on the user's request. Only agents change it, when the user asks; an agent that sees a request meant for every screen proposes it as a change to the **Design system** instead of one screen's fix. Interactive designs don't follow it.
A **Named Link** has none of its own: its **Chats** follow the **Design system** of the one member **Project** it names (its first member until the user picks another), and a change asked from them changes that **Project**'s. When that **Project** leaves the **Named Link**, its **Chats** stay frozen at the last version until the user names another member. A **Project** never follows another through a canvas **Link**. For a **Project** with an app, its code and `DESIGN.md` are the origin: the **Design system** is imported from them, and a change made in Milagre reaches the code only when the user accepts the agent's offer to carry it there.
_Avoid_: kit (the agent tools' name for it), style guide, primitives

**Token**:
One named value of a **Design system**: a color (with optional dark and contrast values), a text style, a spacing, a radius, a tracking or an opacity.
_Avoid_: primitive, variable, style

**Component**:
A named, reusable piece of a **Design system** (a button, a card, a tab bar), drawn from **Tokens**. A screen places instances of it and may set only the properties it exposes (label, icon, visibility, fill, opacity).
_Avoid_: symbol, primitive, template

**Background task**:
Work that outlives the **Chat**'s turn and reports back to it by itself: a background subagent, a command the agent ran in the background, an MCP task, or an advisor. A **Chat** whose turn ended while one still runs is "in the background", with how many still run, on every surface; a failed last turn shows as failed instead. Anything that would end the agent process (handing the **Chat** to another provider, Reload, a move to another folder) is refused until the background tasks running in that process finish. After a **Usage limit**, switching to another Account or provider stops the limited process's remaining tasks and continues the Chat from its saved progress.
_Avoid_: job, child (Codex's term for a subagent)

**Browser page**:
A page in a Chromium browser on the host that a **Chat** may view and control. It belongs to the **Chat** whose agent process started its browser, or to a **Chat** the user attached that browser to. See [host](docs/host.md).
_Avoid_: tab (a browser's own UI term), session (the page's sign-in state is part of it, not a separate thing)

**Terminal**:
An interactive shell the user opens in a **Chat**. It starts in that **Chat**'s **Worktree** (or a shared Chat's workspace folder before its first Worktree is created) with the user's own environment and the shell chosen for that computer. Automatic selection uses installed zsh on Linux or the user's login shell otherwise; changing the choice applies only to new **Terminals**. It belongs to the **Chat** that opened it. With **Workspace tabs** on, that device shows the same Terminal drawer below every tab of the Worktree or Link. Otherwise each Chat shows only its own Terminals. The **Chat**'s agent neither reads nor types in it. A **Chat** can have several. A **Terminal** keeps running when the desktop app closes, and ends when its shell exits or its **Chat** is archived. See [host](docs/host.md).
_Avoid_: console, shell (the program running inside a **Terminal**)

**Workspace tab**:
A **Chat**, **Subchat** or page a **Worktree** has open on one device, in a strip across the top bar on a computer and an iPad and in the right panel on a phone (Settings › Experimental). Every **Chat** of a **Worktree** Milagre made shares one tab set, and so do the **Chats** of a **Link**; a **Chat** in the Project folder or without a **Worktree** has its own. Each device keeps its own tabs, order and the one in front. While tabs are on, the sidebar keeps one row per **Worktree** or **Link**: its main **Chat** (its oldest live **Chat** that is not a **Subchat** of another **Chat** in it) stands for it, shows the most pressing status of all its **Chats**, opens on the tab in front, and is Done, Snoozed or deleted with all of them. Its other **Chats** live only as tabs. Closing the main **Chat**'s tab asks first and keeps the **Chat**; closing a **Subchat**'s only closes the tab; closing any other **Chat**'s moves it to Done, where Reopen brings its tab back. The strip's + opens a New tab that lists what it can become.
_Avoid_: tab alone where a **Browser page** is meant

**Task list**:
A **Chat**'s tree of tasks, at most three levels deep, written by the agent with Milagre's `tasks_set` and `task_update`. Saved with the **Chat**; a provider's own todo list fills it until Milagre's tools take over.

**Validation**:
A **Project**'s commands (typecheck, lint, tests) that Milagre runs itself in a **Chat**'s **Worktree**, after a task that changed files or when the user or agent asks, and records in the **Chat** as passed, failed, interrupted or not run, with each command's exit code and log. Only exit codes count: an agent saying its tests pass is not **Validation**. A result goes out of date once a file Git doesn't ignore changes after it ran. See [chat-storage](docs/chat-storage.md#validation).
_Avoid_: checks (GitHub's CI checks on a PR), verification

**Phase**:
Where a **Chat**'s work is (Start, Plan, Build, Test, Review, Merge, Release, Done), set by the agent with `phase_set` and drawn on the Tasks pill's phase graph.

**Connector**:
A remote MCP server Milagre signed in to once on a computer, such as one Slack workspace. Several can reach the same service (Slack company A and Slack company B). Every Account's **Chats** can use its tools unless the user turned it off for that Account. The sign-in never leaves the computer. See [connectors](docs/connectors.md).
_Avoid_: Connection (spec 001), integration, MCP server (an Account's own configuration)

**Document**:
A page or database in a service a **Connector** reaches (Notion first), attached by its URL to one **Chat** or to one **Named Link**, with an optional note saying when it matters. The agent is told the Document exists and reads it through the **Connector** when the work depends on it; Milagre keeps no copy of its content. A **Named Link**'s Documents reach every one of its **Chats**, old and new, on top of each **Chat**'s own. A **Chat** in any **Project** or in the **Chats home** can have Documents.
_Avoid_: link, linked doc (a **Link** joins Projects or Worktrees), vínculo, attachment (a file or image sent with one message)

### Linking

**Named Link**:
A named, selectable set of two or more **Projects** in the desktop sidebar. Its shared **Chats** each have one canonical conversation in one folder, and create their own isolated **Worktree** in a member Project, on one branch name shared across members, the first time they change it. The agent can edit all Worktrees owned by that Chat. Editing a Link's members changes only Chats started afterwards. Named Links do not create or replace canvas Links. See [links](docs/links.md).

**Link**:
A symmetric, persistent relationship between two **Link** endpoints, each a **Project** or a **Worktree**. The user draws it on the canvas, or an agent makes one between two **Worktrees** with `worktree_link`. Every **Chat** on either side sees the other side's state and can make a **Delegation** to it. A **Link** reaches one hop only: X–Y and Y–Z do not let X see or delegate to Z. It has no type and lasts until the user removes it or a **Worktree** endpoint stops being active. A **Project** endpoint stands for all of that project's active **Worktrees**, including ones created after the **Link**.
_Avoid_: Connection (the typed, possibly temporary relationship in spec 001, a separate feature), vínculo

**Delegation**:
A request from a **Chat** for work by another **Chat**, delivered as a message to it and carried out by that **Chat**'s own agent. The receiving **Chat** is on the other side of a **Link**, or in any **Worktree** of the requesting **Chat**'s own **Project**, which needs no **Link**. The requesting agent picks the receiving **Worktree** and **Chat**, opening a new **Chat** when none fits. It appears there as a message from the requesting **Chat**, never as the user's. If the receiving agent is mid-turn, it steers that turn; if it is waiting on the user, the **Delegation** waits too. Across a **Link**, the requesting agent never edits the other side's files itself. When the receiving agent finishes, a **Delegation report** appears in the requesting **Chat**.
_Avoid_: remote edit, cross-worktree edit

**Delegation report**:
A summary of what the receiving agent did for a **Delegation**, posted to the requesting **Chat**. Its agent gets it with the start of its next turn. Outside a **Negotiation** it never starts a turn there on its own.

**Negotiation**:
A back-and-forth of **Delegations** between two **Chats**, across a **Link** or inside one **Project**, where each **Delegation report** starts a turn on the other side, until one agent concludes it with a summary of the agreement. The requesting agent decides on its own that a request needs a **Negotiation**, and only it can; the user never has to ask for one, and the receiving side can't turn a **Delegation** into one. It stops after at most 10 rounds, when the user stops it, and pauses while either side waits on the user.
_Avoid_: consensus mode, auto-chat

### Routines

**Routine**:
A saved prompt plus a **Trigger** plus a target, kept by the **Computer**'s daemon so it fires while no window is open. Off until the Routines switch in Settings › Experimental is on. A target can be Angelo, whose **Runs** each become an Angelo task ([orchestrator](docs/orchestrator.md#routines)).

**Heartbeat**:
A **Routine** whose target is an existing **Chat**: on a schedule, Milagre sends its prompt back into that **Chat** as a new turn. The **Chat**'s agent sets it on its own **Chat** with Milagre's `heartbeat_create`. Every **Heartbeat** ends: after 7 days by default, at most 30, after its maximum **Runs**, when its **Chat** is archived or gone, or after three failed **Runs** in a row.
_Avoid_: reminder, cron job

**Babysit**:
A **Heartbeat** Milagre adds to a **Chat** that opened a PR, when Babysit PRs is on. It checks the PR itself and wakes the agent only when something changed.

**Trigger**:
What fires a **Routine**: a schedule, a Linear event, a webhook, or a skill of its own that a **Chat** uses. Used loosely for a **Routine** whose target is a new **Chat**.

**Run**:
One firing of a **Routine**. It acts, is quiet, fails, or is skipped because its **Chat** was busy or the **Computer** missed its time.

**Flow**:
A **Routine** whose **Runs** go step by step instead of one turn on one prompt: agent steps (each a turn in a **Run Chat** that hands back typed fields), Ifs that pick a path, Loops that go back to an earlier step, approvals, waits, and actions (open a pull request, comment on Linear). Edited as a draft and published as numbered revisions; a **Run** keeps the revision it started on ([routines](docs/routines.md)).

**Step**:
One part of a **Flow**. An agent step hands its fields back with `flow_step_output`; later steps read them as `{{step.field}}`.

**Receipt**:
What a **Flow**'s action step keeps once it acted (the pull request it opened or found, the comment it posted), so a restart or a retry never does it twice.

**Test run**:
A dry **Run** of a **Flow**'s draft on the last issue it ran on: actions are skipped, approvals pass by themselves, and it never counts.

**Angelo**:
An Experimental bot the user talks to in one conversation. It answers questions about its work and starts each request as a **Task Chat** in the **Project**, on the model, **Account** and computer it picks, after expanding the request into a brief. Code, settings files and MCP tools still call it `orchestrator`; the user-chosen name defaults to Angelo.

**Idea**:
Work **Angelo** proposes on its own, as one of its messages in the conversation with Do it and Not now under it. It only reads until the user says Do it, which starts it as a **Task Chat**.
_Avoid_: suggestion (that is the composer offer from another **Chat**), proposal

**Reaction**:
An emoji the user or **Angelo** puts on a message in **Angelo**'s conversation, at most one from each. It needs no reply.

**Task Chat**:
A **Chat** that **Angelo** started. It stays in **Angelo**'s task list and out of the sidebar until the user moves it to the sidebar.

**Run Chat**:
A **Chat** a **Run** opened. It lives in its **Routine**'s Runs list, out of the sidebar, until you send it a message, pin it or rename it.

**Quiet run**:
A **Run** whose reply, after its last tool step, starts with `(pass)`. Its divider collapses, its reply is hidden, and it sends no notification.

### Computers and devices

**Computer**:
A Mac running Milagre, whose daemon owns its **Projects**. "This Mac" is the **Computer** a window runs on; other **Computers** can be paired to it.
_Avoid_: host, machine, server (code says host; the UI says computer or Mac)

**Device**:
A phone or **Computer** paired to a Mac. That Mac's Settings › Devices lists each one, says whether it is connected now or when it was last seen, and removes it.
_Avoid_: client (any connection to the daemon, this Mac's own window included)

## Relationships

- A **Project** has one or more **Worktrees**; an ordinary **Worktree** has one or more **Chats**. A named Link's shared **Chat** owns one **Worktree** per member **Project**.
- A **Computer** has one **Chats home**, which holds one **Worktree** per project-less **Chat**.
- A **Chat** has zero or more **Terminals**; each **Terminal** belongs to exactly one **Chat**.
- A **Chat** or a **Named Link** has zero or more **Documents**; each **Document** names the one **Connector** that reads it.
- A **Link** joins exactly two endpoints; each endpoint is a **Project** or a **Worktree**.
- A **Delegation** goes from one **Chat** to one other **Chat**, along exactly one **Link**, or along none inside one **Project**.
- A **Negotiation** involves exactly two **Chats** and is made of **Delegations** along one **Link**, or inside one **Project**.
- A **Project** lives on exactly one **Computer**, whose daemon is its only writer ([host](docs/host.md)).

## Example dialogue

> **Dev:** "X and Y are linked. In X's chat I asked for the new endpoint to be wired into the frontend."
> **Domain expert:** "Then X's agent makes a **Delegation** to a **Chat** in Y. Y's own agent edits Y. X only gets the **Delegation report**."
> **Dev:** "And if the two have to agree on the payload shape first?"
> **Domain expert:** "X's agent opens a **Negotiation** by itself. Each report starts the other side's turn until one of them concludes."

## Flagged ambiguities

- "Connection" in spec 001 and "Link" here are different features: spec 001's Connection is typed and can be temporary; a **Link** is untyped and persistent.
- The UI and README say "workspace" for what this glossary calls a **Project**.
