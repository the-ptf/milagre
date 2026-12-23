# Angelo

An Experimental bot (Settings › Church › Angelo; `orchestrator` in code, tools and settings files) the owner talks to in one conversation: it answers questions about
its work, runs builds, tests, deploys, analyzers and commands in any Project on the spot, and turns requests for code
changes into task Chats, picking the Project, role, model, account and computer for each. Each
computer's host owns its own Angelo in `orchestrator.json` (settings, tasks, owner memory and the last 150 messages
of the conversation); the desktop and phone read it with `orchestrator:read` and follow `orchestrator:changed` (the phone
gets the `orchestrator` signal). On desktop the Chat | Board switch is visible by default; the phone has no Board, only the task list. Settings › Church › Angelo › Sidebar and notifications › Show the board controls its visibility.

## Suggestions in other Chats

Settings › Church › Angelo › Stepping into Chats › Suggest separate work in Chats is off by default on each host. With Angelo and this preference enabled, the Chat agent can call
`orchestrator_suggest_work` with a title and brief. The host binds the suggestion to the calling Chat. “Chats I work in” excludes Routine Runs, task Chats and
Subchats. “Every Chat” includes them. Angelo's own assistant and runner Chats always stay out.

Desktop and phone read the owning host's pending suggestion. Accept sends the visible title as the task. Selecting the title expands the brief and shows
the permission mode. Accept with the brief open includes its text in the task. The host caps execution at the source Chat’s permission mode and Project grant.
Accept commits the decision and the new task together in `orchestrator.json`, so another client
or retry cannot start it twice. When placing the task on a paired computer, both hosts use the same task ID. If the reply is lost, the
origin reads the peer’s task by that ID. The peer saves a receipt with the task. Re-route can repeat a lost start against that same receipt store. An archived task stays retired, and an older reservation without a receipt-store ID requires checking the peer’s history. The source Project stays selected when it is eligible. The new task requires a separate Worktree even if creation fails.
Not now dismisses the suggestion. An accepted confirmation lasts three seconds, with a fresh countdown after the pointer leaves. Undo retracts a handoff
before task execution starts. Turning suggestions off clears the trays and preserves tasks already accepted. A folder-confined phone can read suggestions for its allowed Chats. Decisions require an unrestricted connection. Angelo keeps the source Chat on task messages so the phone can still check access after the board row is dismissed.

## Ideas

Angelo proposes work on its own as **ideas**: an ordinary Angelo message in the conversation (`kind: "idea"`, the proposal in
`message.idea`). The bubble reads "Idea · after #1702" (the `after` label: the task's newest PR, else its title; "Idea · from the morning scout" for a scout idea, `ideaLabel` in `@milagre/shared/orchestrator-ideas`) with ⋯ (Ask me tomorrow,
Don't suggest like this) in its top right, then the Project's icon level with the title, the problem in one short line (`message.text`)
and a short detail line (the Project's name and `detail`, such as "failing since 07:12"). See the brief opens what the task would be
told, so the owner can read it before Do it. Do it and Not now sit under the bubble. Ideas carry no file or PR chips. Nothing an idea names runs until the
owner says Do it; the agents that find ideas only read. `ideas.cjs` owns them: `orchestrator:idea:resolve(messageId, action)` with
`accept`, `dismiss`, `later`, `never` or `undo` decides one from the apps, and it is denied to folder-confined phones and to agents.
The other way is a typed reply, which `orchestrator:send` reads as one only when it didn't come over MCP (`typed`), so neither an
agent nor an MCP connection can approve an idea for the owner.

- **Do it** adds the owner's "Do it" message, quoting the idea, and starts an execution task briefed with the idea's title and brief. It
  runs in the idea's Project only (the task's `pinnedProjectPath`, which routing can't change, and an execution grant of that one
  Project) at the task permission mode, like a task the owner types: the owner's Angelo setting when they chose one, else ("Same as
  the Chat") the mode of the task that found it. The usual start window, Start now and Cancel apply. Undo retracts it until the task
  starts, and after a Cancel; once the task is gone from the board Undo refuses, since it may have run.
- **Not now** drops it. **Ask me tomorrow** holds a copy in `ideas.held` (`again: true`) and asks again when tomorrow's quiet hours end
  (9:00 with quiet hours off), moving the message to the end of the conversation; the copy survives the 150-message history cap. **Don't suggest like this** adds an owner memory note ("Don't suggest ideas like …", source
  Conversation, scoped to the idea's Project), which task Chats read; Undo removes it.
- **Typed replies.** A message that says only yes or no (`ideaReply` in `@milagre/shared/orchestrator-ideas`, English and Portuguese)
  decides the idea it quotes, or the newest message when that is an open idea and Angelo isn't waiting for the answer to something it
  asked earlier. Only a reply that quotes the idea may say more: a clear yes and what it adds ("yes, only on desktop") start it with
  the addition in the brief, and any doubt ("yes, but not now") doesn't. Everything else, MCP sends, a call's speech and messages with
  attachments go to the router whole, which reads each idea's title and answer in the conversation: starting work nobody approved or
  losing a request is worse than asking. Answering several ideas in one free-form reply needs a router intent, which doesn't exist yet.
- **Follow-ups.** Settings › Church › Angelo › Ideas › Suggest follow-ups after my tasks (off by default): after a task Chat's first
  completed turn that isn't blocked or queued, the host asks it one side question (`FOLLOW_UP_PROMPT` in `idea-follow-ups.cjs`) and
  marks the task `followUpAt` so it happens once. The side question is a /btw session (`btw.cjs`): forked from the task's Chat,
  `analysisOnly` whatever the task's permission mode, so it reads and can't change anything, and it shows and stops like any side
  question. Besides the reads it gets `orchestrator_propose_idea` (title, a one-line text naming the problem so the owner recognises
  it, an optional detail, and the brief the task would get), which only that session has, and calls it at most once or says "Nothing
  to add." It is told the titles already proposed in the Project, so it doesn't reword one. The look waits for a later turn while the
  Chat shows a side question, running or answered, since it would replace it. Remote, analysis, review and Routine tasks are skipped.
- **Daily scout.** Settings › Church › Angelo › Ideas › Scout my Projects every morning (`ideasScout`, off by default) keeps one Routine named "Daily scout"
  in Angelo's Routines, every day at 9:00 in the computer's time zone (`scout-routine.cjs`; its id is `ideas.scoutRoutineId`). It is
  created while Angelo and the setting are on, removed when either turns off, and re-checked on startup and whenever the setting or the
  Routines change. Deleting it in Routines turns the setting off instead of bringing it back; pausing it leaves the setting on. Its
  prompt is the scout's brief (`SCOUT_PROMPT`) and the owner can edit it. A Run of this Routine isn't an Angelo task: the wiring
  hands it to `scout.cjs`, and the Run finishes `acted` ("2 ideas") or `quiet` ("Nothing worth doing today") with that summary, or
  fails with the reason when it has no idea because a look failed (an account at its limit), so it
  doesn't wait on a task's Chat and never blocks other Routines. The scout looks at up to five of Angelo's local, visible Projects in
  name order and reads only what it can with `gh`, per Project (`scout-signals.cjs`): the default branch's CI with the failed
  GitHub Actions log's tail, the owner's open PRs that are failing, have changes requested, conflict or sat three days, review
  requests waiting a day (from the host's cached PR list), and up to five issues assigned to the owner. Reads that fail leave their
  signals out. Each Project with signals gets one investigation (`scout-wiring.cjs`): a read-only side session like a /btw question
  (`analysisOnly`, Claude when it is signed in, else the first provider with a usable account), at most ten minutes, which proposes
  with the same `orchestrator_propose_idea` tool as a follow-up. At most three ideas per Run, none repeating another's title.
  The Run then posts one Angelo message ("Morning scout: 2 ideas from rdfood and happiergym.") followed by the ideas, in one write
  (`proposeBatch`), with one notification ("Angelo has 2 ideas"). The day's cap, quiet hours and duplicate rule are the same as for any
  idea; ideas that can't post now wait like any held idea, and the intro is skipped when none can post now. Nothing is investigated
  when Angelo or the setting is off.
- **Noise guards.** At most `ideasPerDay` ideas post per local day (10 by default); past it, and during quiet hours (`ideasQuiet`, 22:00
  to 8:00 by default), an idea waits in `orchestrator.json`'s `ideas.held` and posts when its time comes (a one-minute tick in the
  wiring, which also posts waiting ones once quiet hours are turned off or the cap raised). While Angelo or the setting that looks for
  them is off, waiting ideas stay put, Ask me tomorrow's included. At most 30 wait; past that Angelo turns new
  ones away and Ask me tomorrow refuses until the owner answers one. Every posted idea's title, Project and time go to `ideas.recent` (the last 300), which counts the day and outlasts the message
  history: an idea whose title matches one posted lately, held, or in the conversation for the same Project, whatever the owner said to it, is a duplicate
  and isn't posted. A move from held to the conversation is one write.
- **Notifications.** With `ideasNotify` on, a posted idea notifies like any reply Angelo posts on its own (see "Getting back to the owner"
  below): a waiting notice for `ANGELO_NOTICE_CHAT` with an `angelo:<message id>` request id and no `source`, so desktop, the
  daemon's phone push and the tap that opens Angelo treat it the same way.
- **Out loud.** With `ideasVoice` on (the default; it does nothing until an idea exists), a call asks about the newest open idea once
  Angelo has answered something in that call, nothing waits on the owner and four quiet seconds passed (`idea-mentions.ts`): at most one
  idea a call, and each idea once per run of the app, on whichever voice gets to it first. Only a yes to a question the
  owner just heard may start a task: the question counts once all of it played, and a question that was skipped, failed or was talked
  over counts for nothing and can be asked another time. The app then sends that idea's id (`idea`) with the next thing the caller says,
  and only then does a spoken yes or no decide it; any other speech, "yes, and add tests" included, goes on as a normal call turn. Such a turn is never sent before its continuation hold ran out, since a yes
  can't be taken back. The host answers with a fixed line (`IDEA_SPOKEN`), so the call hears it at once. A realtime call is asked to
  bring the idea up and answers it with the `answer_idea` tool, which the app refuses unless the caller's first turn after that question
  made the model call it. Glasses mode chimes and asks while it stands by, at most every half
  hour and never over a board prompt; the next thing the wearer says, within two minutes, may answer it. A call's board lists the open ideas
  too, so "any ideas?" works at any time; those are answered in the chat.

Older apps show an idea as a plain Angelo message without the buttons; a typed yes or no still decides it.

## The conversation

Explicit `run on <provider>: <work>` requests take the [direct path](providers.md#direct-requests): a visible Chat,
no router call and no task. All other sends follow the conversation flow below.

Every ordinary send stores the owner's message with `pending` set, and one router model call (`router.cjs`) reads it with the
conversation's last 10 lines, the open tasks, the Projects' hints and the owner memory. It returns either a reply
(`intent: "chat"`: what's running, a status check), stored as a bot message with no task, a [run](#running-things-in-a-project)
in a Project, or a task: Project, role,
title, the reply the owner sees ("On it…") and a brief. The brief expands the message into the prompt the agent gets
(what to change, how to verify, what done means), with a one-line summary, the assumptions it made and up to six
checks; `task.request` keeps the owner's own words. A check is a `rule` (one shell command run from the repository root
that exits 0 only when it holds) or a `look` (a visible result the agent shows evidence for). The card folds them into
one "Done when N checks pass" row that unfolds inside its own box, never below it; open, the owner removes or adds one check at a time with `orchestrator:task:checks`
(`{ add }` or `{ remove }`, applied on the host to the latest list so two quick edits never undo each other) until the
task starts, each edit restarting the wait. A rule keeps its command exactly and a look its words: a rule over 1,000
characters or a look over 300 is refused, never cut. No MCP tool writes checks: agents don't set the bar they are held to. They stay apart from `task.prompt`; every
start (after the wait, after the owner picks a Project, on another computer, which gets them with `orchestrator:start-here`, or already in the prompt when its
`orchestrator:capacity` doesn't say `doneChecks`)
renders them with `checks.cjs` as the prompt's last "Done when" section, asking the agent to report each rule's exit code
and show evidence for each look. Angelo doesn't take the agent's word for the rules it
may run: `rules-lane.cjs` adds them to the Project's validation commands for that task's Chat, so after every completed
turn the validation runner runs them in the Worktree and only exit codes count, even when the Project has no commands or
"Run after each task" is off. A model wrote them, so Angelo runs a rule on the host only once the owner approved it
(`task.rulesApproved`: they pressed Start now or edited the checks) or when it is one of the Project's own validation
commands, which then runs once, as that command in its own folder; the rest stay advisory, for the agent to run, and so do every task's rules on a computer it was sent to. A task
with rules never joins another Chat's run in its Worktree: it waits for it and runs its own. The first failing run sends the agent one fix round through `messageTask` with the failing output and
a note not to edit the checks, tests or lint to pass; failing again puts the task in Needs you through `blocked`. Looks
are not judged yet. Ask mode records the run as not run, as for any validation. When one missing answer would change the work it asks a single question instead of
starting: the task waits in `needs-answer` and `orchestrator:task:answer` appends the answer to the prompt. Desktop and phone show
that question in the conversation, under the task's last message (`askedAfter`), never in the composer's Needs you card. A briefed
task then waits `startDelaySeconds` (Settings › Church › Angelo › Starting tasks › Wait before starting: any whole
number from 0 to 600, 10 s by default) in `waiting`, so the owner can read the brief and Start now
(`orchestrator:task:start`) or Cancel (`orchestrator:task:cancel`); the host reschedules waiting tasks after a restart.
With `autoStart` off (Start tasks on their own) the task waits with `startAt: null` and no timer until the owner starts or
cancels it, restarts included. Started, failed and cancelled tasks leave an event message, and a task's result comes
back as a reply ([Getting back to the owner](#getting-back-to-the-owner)).

The router reads the conversation the way a long Chat would, within a budget (`recall.cjs`): the newest messages up to
8,000 characters (at most 40, each cut at 800), not a fixed count. When the message asks again something that has left
that window, the developer's closest earlier message and what was answered come back as `<earlier>`, dated, so the router
answers from it, updated by the task list, instead of looking it up again. Memory notes work like OpenBot's: the owner's
own notes, then learned ones, then imported ones, newest first, fill a 4,000-character budget the router always reads;
the rest stay searchable, joining the prompt only when the message shares their words. The assistant Chat searches the
whole kept conversation (150 messages) and every note with `orchestrator_recall`.

The router also sees what each task's Chat is doing (waiting on an approval or a question, blocked, working, finished
its turn, done; `task-status.cjs`), asking each online paired computer for its own tasks with `orchestrator:statuses`
while GitHub answers for the PRs, so "what
needs me?" gets a real answer. A chat reply about several tasks lists their ids in `tasks`, kept on the message as
`taskIds`: the reply sums them up in a sentence or two, and the thread shows each task under it as a row with its
Project and where it stands (needs you, running, checks failing, ready to merge), which opens its Chat. A row whose
PR is open carries its action: Merge (squash, `pr:merge` on the task's computer, after a second tap to confirm) when
`pullRequestReady` says GitHub would merge it now, Open PR otherwise. When two or more rows share one, the list ends with
Merge all N or Start all N. A message that names a Project only gets that Project's tasks (`namedProject`, filtered on
the host so a Project named like the app doesn't list everything). A message that continues one of the listed tasks (`intent: "followup"`) goes into that
task's Chat through `orchestrator:task:message`, forwarded to the computer it runs on, instead of starting another task.
Cancel deletes the task, so the router would otherwise never know it existed: the cancellation stays in the conversation
it reads (events otherwise don't), and up to three recent cancelled tasks are listed apart with what the owner asked and
what was briefed (`cancelledLines` in `recall.cjs`). A message right after a cancel that changes the work ("be more
generic", "only for the phone") is a new task built from the cancelled one plus the change, or a question whether to
restart it; only "never mind" lets it stand. A chat reply never promises work, since chat starts nothing.
Replies never send the owner to other apps or links, even ones in the owner memory.

Photos the owner sends reach the router when it can see images (a Claude router, `claudeModel` marks itself
`seesImages`); a Codex router only learns how many there are. The router treats a message with photos as a task, but
when it still picks a follow-up the photos go with the words: into the started task's Chat, or onto the task's own
photos while it waits or asks, in the same write as its words, so its Chat gets both when it starts or neither
(`joinImages` in `images.cjs`). The relay to another computer carries only text, so a follow-up with photos to a task
placed there starts a new task instead, as does one that would take a waiting task past its photo cap or its prompt (or
a question's answer) past the length a task keeps. A follow-up whose task is being rerouted, or was while the router
decided, even back to the same place, waits as a new task for the owner to pick its Project, so words and photos never
reach a Chat or Project the owner didn't pick: each reroute bumps the task's `reroutes` count, which the router's
snapshot compares. A follow-up whose photos are gone by then fails and says so instead of sending only its words. Photos
reach a Project's own Chat in a run only when the owner named that Project with `@project:`; a photo message the router
would run anywhere else becomes a task (`standAlone` in `task-flow.cjs`). Each message also keeps its photos in
`orchestrator-message-images/` until it leaves the conversation, and `orchestrator:message:images` serves them to the
thread, which shows them as Chats do.
On an iPad wide enough for a docked panel, the phone app shows the desktop layout: the conversation in a centered column
with Today and the task list beside it, hidden and shown from the header.

**Today** (in the Angelo menu on desktop, the Peel menu on the phone) lists what needs the owner, what they could hand Angelo, what
Angelo is on and what got done. `todaySections` in `@milagre/shared/orchestrator-today` builds it; each app maps in its own reads of
the Board, the host's PR list, assigned Linear and GitHub issues and Angelo's Routines, so Today has no host state of its own. It
differs from the Board in one place: a task held for Start now (auto-start off) is under Needs you, since Angelo isn't on it. An issue
leaves Your queue once its link is in a task's request. A row offers Allow only for a command its title shows whole; every other
approval opens the request itself, so nobody approves what they couldn't read.

Change the router's instructions only with `scripts/orchestrator-eval` (see its README): it replays realistic messages
against the real model and grades intent, Project, follow-up target and replies.

Without a router model, or when it fails or times out, the message still becomes a task the old way: keyword routing,
the owner's words as the prompt, no brief and no wait. When the model failed, the reply says why ("Codex couldn't read it
(it isn't signed in)…"), so a broken router doesn't pass for a quiet one. The router runs on the computer's selected
account for its provider, or a signed-in one when that is signed out (`routerAccount`): a signed-out Codex retries its 401s
for about 15 s before failing, which held every message on the working line that long. While it falls back, the accounts
are rechecked at most once a minute, so signing in from the CLI reaches the next message. Like task accounts, the
fallback is any signed-in account of the provider. Agents read the conversation with `orchestrator_conversation` and answer the
Angelo's question with `orchestrator_answer`.

### Reactions

Any saved message from the owner or Angelo can carry emoji reactions, at most one from each side (`reactions` on the
message, `{ emoji, by: "user" | "bot", at }`; `@milagre/shared/orchestrator-reactions`). They are stored with the message
in the conversation, so they survive reloads and restarts and leave with it at the 150-message cap. A reaction never
asks for a reply.

- **The owner.** Desktop shows a smiley beside Reply on hover; the phone shows React and Reply when a bubble is tapped
  (long press stays text selection). Both open the same bar: thumbs up, thumbs down, heart, laugh, party and More for
  24 others. One pick closes it, the same pick again takes the reaction off, and a chip under the message toggles it too.
  Everything goes through `orchestrator:message:react` (`messageId`, emoji or null). Agents reach it with
  `orchestrator_react`, reacting for the owner. The conversation isn't tied to one Project, so the tool needs a
  connection granted All Projects. It answers with only the id and emoji it was sent, never stored state, and it is
  refused while Angelo is off.
- **Angelo.** The router may return `reaction`, one of the quick five, when a person would react (thanks, good news, a
  joke); the host puts it on the owner's message after routing and changes nothing else about the turn. Anything outside
  the five is dropped.

The working line under the thread (`workingLine` in `orchestrator-thread.mjs`, the same on desktop and phone) says what
is happening until the agent writes: "Reading your message…" while the routing context loads, "Deciding what to do with
it…" during the router call (the message's `status`), then the task's `step` while it starts (asking other computers for
room, picking the account, making the Worktree, opening the Chat; `startingStatus`), then the new agent's latest step
(`agentOpening`) until its first text. Its timer counts from the message. The task cards read the same labels.

Each start logs where its time went once the agent first does something (`start-timings.cjs`): `[orchestrator] task <id>
started 5.7s after its message (context 0.0s, router 4.1s, …, first event 1.3s)`, or `failed to start` / `went to
<computer>`. The router call is most of it. Typing to Angelo warms the router (`warmWhileTyping`, at most every 10 s,
`orchestrator:call:warm` with `routerOnly`), which opens a Codex router's thread ahead of the message (about 2 s); a
Claude router gains little. It reads no task statuses ahead, unlike a call's warm-up: a task can start needing you while
you type, so the route reads them when the message is sent. Time spent waiting on the owner (a Project to pick, a
question, the wait before start) is its own `waiting` phase.

## The assistant Chat

The router is one model turn with no tools, which keeps quick answers fast. A question it can't answer from the task
list, the conversation or the owner memory (the owner's calendar, Slack or Linear, the web, a file) is `intent: "assist"`:
the router's reply is one line saying what it will look at ("Checking your calendar."), spoken at once on a call, and the
message goes to Angelo's own Chat (`orchestrator/assistant.cjs`). That is one hidden Chat in the No project home,
made on the first such question and kept in `orchestrator.json` as `assistant`; `session.orchestrator.taskId` is
`ASSISTANT_TASK_ID`, so it stays off Chat lists and out of task sweeps, babysitting and autopilot, which all start from a
task. It runs on Settings › Angelo › Routing › Assistant model (Sonnet by default) and reaches the owner's Connectors
through `milagre` like any Chat (see [connectors.md](connectors.md)); the router sees their names. Each question is sent
with `clientMessageId` set to the owner's message id, and the end of the reply after that message
(`replyAfter` in `linked-tools.cjs`) becomes the bot reply to it.

### Getting back to the owner

Whatever Angelo said it would look into comes back in this conversation, never only in a Chat of its own. The Chat's
answer is saved as a bot message that `answers` the owner's message. When that message already has a bot reply (the
router's "Checking your calendar.", or a call's handoff line), the answer carries `report: true` (`answering` in
`assistant.cjs`). A started task on this computer does the same once its agent's work for a request ends
(`task-reports.cjs`, from the Chat's completion as `chat-activity.mjs` reads it, background work included): "<title>
finished: <the agent's first paragraph, as plain text>" (the thread doesn't render markdown; the Chat keeps the rest), or
"<title> stopped: <why>. Open its Chat to see what happened.", also when the turn ended well but background work it left
running failed afterwards (the tracker alone keeps the turn's outcome). The report answers the request that had reached
the agent when that work started (the latest at its `message-sent`), not the newest message: a follow-up Kiro or Grok
queued behind a running turn gets its own report when its turn ends. A turn's report waits for the Chat's background
work, even when the next request starts or fails meanwhile; a failed turn reports at once. Once per request, so the
owner's own turns in that Chat and the checks' fix rounds don't post again. A turn stopped by a usage limit is moved to
another account, not reported.

Each such message notifies on its own: the wiring's `notify` port (`angeloNotice` in `orchestrator-wiring.cjs`) sends a
waiting notice for `ANGELO_NOTICE_CHAT` with an `angelo:<message id>` request id and the Chat that did the work as
`source`. Finished work from a Chat the owner snoozed sends none, as that Chat's own push wouldn't; a failure still
does. Desktop shows it as a completion notification (Notify on completion), quiet only while Angelo's conversation (its Chat
view, not Board or Routines) is on screen in the front window (`angeloShown`), and opens Angelo on click. The daemon pushes it to phones with Notify on
completion as `milagre-angelo`; tapping it makes that computer Angelo's home and opens its conversation, connecting to it first when the phone holds no
connection to it (a computer hidden from its list; leaving the screen meanwhile cancels that), and it stays
quiet while the phone shows that computer's Angelo (the home, not the open Chat's computer). The hidden Chats behind it
(this one, and a hidden task Chat Angelo started from the owner's message on this computer: `reportedByAngelo` in
`mobile-push.cjs`) hold their own completion push for up to 5 s and drop it when Angelo's notice for that `source`
comes, so a turn the owner started in such a Chat directly, which Angelo doesn't report, still pushes. Approvals and
questions in those Chats push as before (Angelo's "I need your OK" line doesn't notify again), and a visible runner Chat
notifies as any Chat.

The thread gives a `report` its own row (`threadRows`), so it shows while a call or glasses session that asked it is
still live, and a live call speaks it (`announce` in `voice-turns.ts`, desktop `useVoiceCall` and phone
`orchestrator-call`): only while the call listens, never over an answer it waits for or plays, and never while the
caller is saying a request or it waits out its hold (the turn tracker's `speaking`, `spokenRequest().busy`), since
speaking would reset the capture; `announceWhenQuiet` asks again until they settle. Each report is said once, and not
those that came before the call. A task placed on another computer reports nowhere yet (no event stream reaches the
origin's Angelo), and a task's approvals and questions stay in the Needs you card and their push, not in the
conversation. Glasses mode speaks the answer to what the wearer said but no later reports yet; it can use the same `announce` and `reportsBefore`.

Angelo's own Chats (this one and the Project runners below, any Chat whose `orchestrator.taskId` is `ASSISTANT_TASK_ID`)
steer every message that arrives while they work, whatever Settings › Chat › Follow-ups says: the host ignores a Queue
delivery there (`alwaysSteers` in `queued-messages.mjs`), and the desktop, canvas and phone composers say Send now, not
Queue. Only an agent that can't steer, a compaction or a guarded turn still queues. A steered message must not cost the
question it interrupted. When Angelo sends a question while an earlier one is still being looked up in the same Chat,
the new prompt names the earlier question, asks the agent to answer it too when it already has what it needs and
otherwise says it comes back next, and the earlier message's working line says
"Coming back to this after your newer message…". When that turn ends, `replyAfter` reports the earlier message as
`steered` (a later user message reached its turn before an outcome) with how the turn ended, and Angelo asks it again in
the same Chat, so the agent reuses what it already found, under `<message id>:again-<n>` so the Chat doesn't
dedupe it. The answer lands as the reply to the original message, without the owner restating it. Agents often finish
the earlier answer in the steered turn anyway, so the re-ask lets the agent reply only `ANSWERED_ABOVE`, which settles
the earlier message without a second, repeated reply. One message is asked
again at a time per Chat, oldest first; a stopped turn reports "it was stopped" instead, and after two re-asks Angelo
says newer messages kept interrupting it. The same applies when the owner steers Angelo's Chat directly. A call speaks
only the reply to its latest message, so the earlier answer shows in the conversation and the router reads it there. If a retried lookup was already
accepted, Chat returns the original session id. Angelo reads that turn’s saved outcome there by message id, up to the next
request. Answers to questions inside the same turn and Chat’s automatic continuation after a restart stay with the lookup. While Angelo waits for the reply, the owner's
message is `pending`. The working line shows the router’s lead ("Checking the passkey code in milagre-ade…"), then the
Chat’s latest step (`stepStatus`, for example "Reading auth.ts…"), then "Writing the answer…".
If the host restarts during a scope lookup, it clears `pending`, marks the lookup failed, and keeps the recovery record.
Retry marks the original message pending again. A scoped lookup keeps the resolved Project path. If that Project is
unavailable, Retry can still recover a request Chat already accepted. A new delivery needs the owner to choose the Project again.
If Chat saved the input before the host stopped, Angelo waits while
that lookup is queued, running, or due to resume. Removing it from the Chat queue saves a cancellation note with the
owner’s message id and the removed queue entry’s id in the same Chat update. Retry reads that note even if the host
quit before Angelo received the removal notification. If the work was abandoned, Angelo reports the interruption so the
owner can ask again. Angelo removes the recovery record after saving the reply.

The working line has Stop on desktop and phone (`orchestrator:message:stop`, `stopMessage` in `task-flow.cjs`). It
settles the message, adds a "Stopped" event that answers it, and drops a route still being decided. A lookup still in
the Chat's queue is taken out of it (`assistant.stop`). One the Chat already took has its turn interrupted, unless a
newer lookup the Chat took joined that turn or waits to be asked again after it: interrupting would end the newer one
too, so the turn runs on and only the stopped lookup's answer is dropped. The turn is interrupted only while the lookup's message started it (the turn's `starter`, which a message steering in
doesn't change) and is still the newest in that Chat (`interruptTurn` in `orchestrator-wiring.cjs`). That check and
the interrupt happen inside one Project state update, so a message the owner sends or steers with can't land between
them. A turn the owner started in a Project's Chat is never cut short, even when a lookup steered into it. A turn still waiting for a provider handoff's
brief has the handoff cancelled instead, as Stop does. A newer
lookup still queued behind the turn, or still waiting for it to end (a provider that can't steer yet), doesn't keep it
running. The interrupted turn's end is not read as the next lookup's, and the stopped lookup is never asked again. A
call's next message, which waits for the one before to be decided, goes at once.
The Chat's prompt lists the Projects on this computer, so
questions about their code (how something works, what's missing) are answered from it; the router sends those questions
there instead of replying from the task list.

Only that Chat gets the `orchestrator_show` tool (`assistant.tools`, through the wiring's `tools`). It puts the items an
answer is about (issues, events, messages, PRs, files, pages) under the reply as `cards`, one row each with a title, a
detail, a status and a link, so the answer itself stays a sentence. The links in the answer become `sources`, chips
under the reply, while the text keeps only their words (`plainAnswer`). Both are normalized in
`@milagre/shared/orchestrator-cards`.

The Chat runs in the task permission mode (Starting tasks › Permission mode), so a Connector tool that changes something
runs without asking in Auto or Full. In Ask mode an approval or a question in it posts "I need your OK…" as the reply,
once per message; the answer still lands in the conversation after the owner answers in the Chat. Choose **Brain** in
Angelo's menu on desktop and phone or in More on iPad to open its transcript (`orchestrator:assistant:open`).
Only the hidden assistant Chat displays as Brain. Project runners keep their own titles.

## Running things in a Project

A request to run something in a Project without changing its code is `intent: "run"`: builds and betas, tests,
linters, type checks and analyzers, deploys and release scripts, CLIs and shell commands ("build a beta of happiergym",
"run the tests in milagre-ade", "roda o lint no milagre"). It starts no task: Angelo runs it at once in that
Project's own Chat (`assistant.run`), one per Project, made in its main Worktree the first time and kept in
`orchestrator.json` as `runners[projectPath]`. Unlike the assistant Chat it is not hidden: it sits in the Project's
sidebar under Angelo's name, where the owner reads the full output and answers its approvals on desktop and
phone. It carries `ASSISTANT_TASK_ID`, so sweeps and autopilot leave it alone, and it gets `orchestrator_show` and
`orchestrator_recall` too.

Running in the Project's folder is what keeps each Project's safety rules: the provider loads that Project's CLAUDE.md,
AGENTS.md and settings exactly as for any Chat there, and the prompt (`runPrompt`) tells it to follow them, to refuse
and say which rule when one forbids the request (milagre-ade forbids starting an EAS build, for instance), and to treat
the owner's message as their OK for exactly what it asks, so another deploy, a merge or a push to main still waits. It
doesn't change code, commit or push in the runner Chat. Concrete, actionable findings from an analysis, audit or
analyzer run dispatch small execution tasks through `orchestrator_send` with `execution: true`, without waiting for
another request. A request that already asks for a fix ("run the tests and fix what fails") is a task from the start.
The Chat runs in the task permission mode (Starting tasks › Permission mode); in Ask mode an approval posts "I need your OK…
Open the Angelo Chat in <Project> to reply." as the reply. The owner's message stays `pending` with the router's line ("Running the tests
in milagre-ade…") and then the Chat's steps, and the Chat's answer (what ran, whether it worked, the failure's cause)
becomes the reply.

A run needs a Project on this computer. With no Project that fits, the router's run becomes a task, which asks for the
Project. Explicit `run on <provider>: …` requests keep the [direct path](providers.md#direct-requests).

A merged-PR lookup stays in Angelo's conversation. The router can answer from the task list when it covers the
requested scope and time window. Otherwise Angelo's own Chat checks PR origins and merge dates. When the scope is
ambiguous, Angelo asks whether to include PRs from the tasks it started or all PRs in the developer's Projects.
Desktop and phone show the reply's `choices` until the developer answers. Tapping a choice quotes that reply, and a
caller can answer aloud. If the router is unavailable, the host can still ask the scope of a simple merged-PR question
and send the selected scope to the assistant Chat.

## What a call hears

Smart Turn on desktop and 500 ms of quiet on the phone mark a possible end of speech. Both apps keep listening while
Whisper transcribes, and send the words the moment they are written down (`sendTurn` in `voice-speculation.ts`), so
the router works through the continuation hold instead of after it. The hold (900 ms on desktop, 450 ms on the phone)
now only gates what the answer does. The early message carries `holdMs`: the host routes it at once, but a route that
would start, run or look anything up waits out the hold plus a 600 ms margin (`heldBack` in `task-flow.cjs`) and then
starts nothing if the message was stopped. The client's wait is `gated`, so `speakReply` plays nothing of the answer
until the hold ends with nothing more said, or the caller mutes (`openGate` opens only the wait it sent). If the
caller resumes during the hold, `dropEarly` stops the early message at once, `spokenRequest` keeps the words, and the
next turn sends them joined; a cough after that resends the same words. A host older than this ignores `holdMs`, so an
early message's task can start before a continuation stops it.

Once a question stands, the call says a short word in the call language ("Okay.", "Hmm.", "Tá.", made by Kokoro at
setup, `call-acks.ts`, and kept per call rather than per playback) unless some of the answer is already playing
(`acknowledge`). It goes through the reply's
speaker, so the phone's echo check and barge-in treat it like any line, and the answer's first sentence follows it.

While Angelo speaks, the phone compares microphone loudness with the playing line even on devices without system
echo cancellation. It lowers the volume first and pauses only for sustained speech above the echo. A filler or echo
resumes the reply. If transcription takes over a second after an interruption ends, playback can resume while the
transcript finishes. A real request still replaces the reply. Only fresh microphone frames rearm the phone's one
reopen attempt per outage.

While the call thinks, speech is heard as over a reply (`setStrict`): a voice over the thinking music stops the music
and puts the wait aside (`holdThinking`). If it was only a noise, the call waits again and says what of the answer came
(`resumeThinking`). Lines of the answer already being synthesized pause with it, and resume with the wait (`resumeAll`);
so does a final answer that arrived but hasn't started playing, which leaves no wait to hold.
A real question goes out, and `abandonWait` hands the host the message the call waited on, which it
stops like Stop on the working line, so its late answer neither plays nor waits ahead of the new one. On the phone a
message still on its way shows under a temporary `sending-` id the host doesn't know; the call keeps the stop
(`unstopped`) and sends it once the host's copy of that message shows up (`dueStops`). The phone sends its temporary
id as `sentAs` and the host keeps it on the saved message, so two sends with the same words are told apart. A send that failed on
the phone may still have been saved, so the stop waits for its message until the call ends; an older host ignores the
field, and such a stop is never sent. Tapping the mascot
while it thinks does the same without a new question. Mute works in every phase (`toggleMicrophone`): while Angelo
thinks or speaks, the microphone goes off and the reply carries on, and the call shows as muted once it would listen.

After 2 s of thinking, desktop and phone play the same 20-second loop of soft keyboard notes, so a quick reply never
starts it. The speaker silences it with `hushThinking` right before each sentence plays, not when React catches up
with the phase: that also cancels a cue still waiting to start, and on desktop the sentence waits out the cue's 30 ms
fade. The loop also stops when the call ends.

## What a call says

Each call turn first goes to a fast model on the host (`call-triage.cjs`): Haiku 4.5 when the router runs on Claude,
GPT-6-Luna when it runs on Codex, none on other providers. It reads the board as it stands: the Projects, the task
list with each Chat's status and PRs (the router's own lines), this computer's other Chats that are working or waiting
on an approval or question (`call-board.cjs`), the Pull requests page's open PRs from its cache, and the last few lines
of the conversation. The call's warm-up starts its process and reads the board while the caller is still talking. It
returns `answer` only when the board answers the message (counts, statuses, what needs the owner, small talk) and it is
sure (confidence 0.7); the answer is the reply to the message and the router never runs. Anything else is `handoff`:
one sentence that names the task, PR, Project or service and says Angelo will tell them in the chat, spoken at once as
the message's draft and saved as its reply once the call's hold passes, so the call stops waiting and its thinking
music stops. The message stays `pending`, and the router then routes it as before, told what the call promised, with
no draft spoken: the task card, the lookup's answer or the run's result land in the conversation, written for reading,
as a `report` the call speaks once it listens again ([Getting back to the owner](#getting-back-to-the-owner)).
A part of the board it couldn't read (the read timed out, or the PR list came back with errors) is "not known right
now", never empty, and with no board at all it can only hand off. A typed message, a reply to a message, photos,
videos, a Routine Run, an execution handoff, an analysis or a message over 2,000 characters skip it, and a fast model
that is missing, signed out, unreadable, unsure or slower than 2.5 s leaves the turn exactly as below.
Both apps wait for the first bot message that `answers` the caller's message; a later one is a report.

On a call the host speaks the router's reply as it is written (`draftReply` in `task-flow.cjs`): `speakableDraft` hands
over its first clause once that is 20 characters long, then whole sentences, and `speakAhead` has Kokoro make each piece
while the app is still waiting for it. The apps read the same `replyDraft` and speak what it added (`speakReply` in
`voice-turns.ts`), so both sides must cut it with the shared `speakableDraft`, or the app asks for lines the host never
made. An answer over 600 characters is said as its first sentences up to about 350, then "The rest is in the chat"
(`spokenAnswer`); the thread keeps all of it.

Both clients cache a short spoken reminder in the call language after setup. A failed send, a 90-second reply
timeout or skipped audio can then direct the caller to the chat even when the host is unreachable. The call pill
keeps the reminder until the next request or hang-up. If the reminder itself fails, the call goes back to listening.

The client logs one `[voice-turn]` record per turn that starts playback, with durations only. From the last voiced
frame, `transcriptMs` includes endpoint detection and time until the transcript is available to send. `holdMs` is
the remaining continuation wait. `routerMs` runs from send to the first speech request and `synthesisMs` to the first
audio received, including transport and any benefit from synthesis ahead of time. `playbackMs` and `totalMs` use the
player clock to estimate playback start. They cannot measure delay between the player and the listener.

The thread folds a call into one "Call with Angelo" line and hides it while the call is live, so a task started or a
lookup answered after a handoff would leave nothing on screen until hang-up. `threadRows` gives each task message of
the call (its brief, Started, failed, cancelled) and each `report` a row of its own after the call's line: the task
card with its countdown and Start now shows the moment the router places it, and a late answer the moment it lands, on
desktop and phone, while the call's transcript still holds every line.

## Realtime voice

Settings › Angelo › Voice calls › Realtime voice (Experimental, off by default, desktop and phone) sends calls through
an OpenAI Realtime model instead of Whisper, the router and Kokoro: about a second to an answer instead of several. It
takes a model (`REALTIME_MODELS`, GPT Realtime 2.1 mini by default) and an OpenAI API key, saved as the
`REALTIME_VOICE_KEY` secret on the host. The key never leaves the host: `vault.hostValue` reads it for the host's own
use and logs it with delivery `host`, and both apps only write it.

`orchestrator:realtime:start` (`realtime.cjs`) mints a 120-second client secret whose session carries the call persona,
the board as the call's triage reads it (`callBoard`, `boardText`), the call language and speed, and three tools:
`read_board`, `handoff` and `answer_idea`. Desktop sends its WebRTC offer and gets the answer back, because the renderer's CSP allows
no connection to OpenAI; the host posts the offer with the client secret. The phone has no WebRTC without a native
dependency, so it takes the client secret and opens a WebSocket itself (React Native's takes headers), streams its
16 kHz call microphone resampled to 24 kHz, and plays the reply's PCM as short WAV files (`createPcmPlayer`). Frames
that are only Angelo's own voice go as silence (`createEchoGate`), or the server's voice detection would cut the reply.

Both transports share one state machine, `createRealtimeCall` in `realtime-voice.ts`: phases, tool calls answered by
`orchestrator:realtime:tool`, talking over a reply (WebSocket truncates the item at what was heard; WebRTC cancels and
clears the output buffer), and each answered turn saved through `orchestrator:realtime:turn` (`recordCallTurn`) as a
user line with `call` and a bot line that answers it, so it folds into the "Call with Angelo" row. `handoff` sends the
request with `{ call, promised }`: the message goes to the router like a call turn, but `flow.promise` makes the
promise the model just said its first reply (`createPromises`), with no triage and no draft, and the router is told it.
Later bot replies to a handed-off message, and a task that failed to start from it (`lateAnswers`), are said on the
call once it is quiet. If the call can't start (off, no key, OpenAI refuses it, no network) the app shows why and starts
the local call instead; End during setup cancels that attempt (an attempt counter, checked after each await), so it
neither adopts a later call's state nor falls back. Saving the key from Settings waits for the secret list and sends the
saved secret's scope and use rules back with the new value, because `secrets:set` replaces the whole record.

## Task Chat visibility and parent navigation

A Subchat's parent must be in its own Project, and Angelo spans every Project, so a task Chat is a normal Chat
marked `session.orchestrator = { taskId, hidden }`. `isHiddenTaskChat` keeps it out of every Chat list while `hidden`;
Move to sidebar clears the flag. It is the Run Chat pattern, with no "shown while waiting" exception: a task that needs
the owner shows in Needs you on the board instead.

A same-Project Delegation can later adopt a task Chat as a Subchat. Its parent and its Angelo task
remain independent. The phone keeps the parent bookmark above the task controls, including Try again
when offline. Hiding offline activity leaves the owner's Queue preference in effect for follow-ups.

A started task in Angelo's conversation opens its Chat directly. A first send can fail after the host creates the
Chat. Keep the failure in Needs you and let Open Chat reach that session. The next turn in that same Chat
clears the startup failure on the executing host. On the phone, Angelo task under the Chat
title opens the routing details and task actions. Keep the originating Angelo home on both routes so a change of
home during navigation cannot send the task lookup to a different board.

When the computer is offline, a Project preview alone cannot establish that the phone has saved messages. The home computer and phone pair
independently, so a computer name can match more than one pairing. Verify the executing task ID on the saved
session before switching computers. Check the Chat page for that computer, Project and session even when the
sheet opened before the task started. The phone may already have saved the page in the background.
Without it, show the task and routing details. With it, identify the saved copy. A queued reply belongs to that
session. If Angelo replaces the Chat, desktop and phone use the saved task ID to show replies marked
failed before dispatch in the new, writable Chat on the same computer and Project. If delivery may have
started, check delivery in the original Chat. Only the owner can choose Send to this Chat. During a
handoff two Chats can share a task ID until the original agent stops. For every queued task reply, including its first attempt in the original Chat, ask the executing
computer whether the task still owns the writable Chat before uploading attachments and before dispatch.
Check the destination before moving a reply too.
Fleet allows this yes-or-no check only within a shared Project. It keeps the full Angelo snapshot private.
The host checks the expected task ID again when accepting the message, after checking for duplicates.
The reply goes behind messages already queued in the replacement Chat.

An upload timeout can leave the reply queued for automatic retry. It keeps its place and holds later
messages while Milagre retries. Only a redirected reply marked failed before dispatch lets later messages
through. It stays in the tray for cancellation or manual retry. Choosing Retry puts it at the end of
the queue. If dispatch may have started, later replies wait for the computer to confirm delivery status.

The last connection time describes the computer. Try again refreshes the computer and the active Project.
After the Project reconnects, the phone retries the Chat page.

## Moving and deleting tasks

The owner can move a task to another column by hand: drag its card, or pick Move to from its menu (the card's ⋯ button
or right-click on desktop, the task sheet on the phone). `orchestrator:task:move` stores the column on the task Chat as
`session.orchestrator.column`, where `placedColumn` makes it win over the derived one, until the Chat's next
`turn-started` clears it like `blocked`. Done is not stored there: moving to Done marks the Chat Done, and moving out of
Done clears that mark. A task held in a column the owner picked is never swept.

Delete task (card menu and task header on desktop, task sheet on the phone) runs `orchestrator:task:delete`: it deletes
the task's Chat through `chat:delete` (which stops its agent) and drops the task. When the delete fails the Chat is
archived instead, so a hidden task Chat is never left behind. Its Worktree and branch stay. Desktop waits out the usual
Undo toast first; the phone asks to confirm. A task on another computer forwards both commands to it.

## Routing

`orchestrator/router.cjs` asks the router model (Haiku by default) for a Project, role and title over each Project's hints
(its AGENTS.md, CLAUDE.md or README, or hints the owner typed) and the owner memory. When the model is missing, slow or
names a Project that isn't listed, keyword matching on names and hints decides. With no Project, the task waits in Needs you
unless Settings say Best guess.

The role sets provider, model and effort. Angelo ranks signed-in accounts by the fullest window in their cached usage.
An account with measured room takes precedence over one with no reading. When the owner chooses to use the Project's
account, it stays preferred until it reaches its limit. Angelo pins the chosen account on the task Chat as
`orchestrator.accounts[provider]`, leaving the Project's account assignment in place.

Every task gets its own Worktree, or runs in the Project folder when making one fails. If a usage limit stops the first
turn before it produces output or runs a tool, Angelo makes a new Chat on another account in the same Worktree, then
archives the first one and sends the task there. When the provider is full, a role on another available provider can
take it. If every usable account is full, the conversation shows which providers are limited and the next known reset.
A limit after work begins stays with its Chat, and so does one whose Chat holds a queued follow-up, which the move would
lose. When the new Chat can't be made, the task keeps its first Chat. In those cases the normal limit recovery, account
switching included, takes over for that Chat; it waits only while Angelo decides. The new Chat gets nothing until the
first one has stopped: if its agent won't stop, Angelo unarchives the first Chat, archives the new one and leaves the
limit on the card. That archive already cancelled the first Chat's automatic continuation, so it continues by hand.
Paired computers apply the same routing on the host running the task and pick up replacement Chats and exhaustion
notices on the next board sweep.

## Choosing an analysis agent

An explicit analysis request selects its own provider and model in the same message, on desktop, phone or a call:

- `/analyze codex/gpt-6.2-astra: review authentication in milagre`
- "Use Codex 6.2 Astra to analyze authentication in milagre."
- "Can you analyze authentication in milagre using Codex six point two Astra, please?"

The model must be offered by that provider on the receiving computer. A provider alone (`/analyze codex: ...`) selects
its reported recommended model once. Spoken names match the reported name or id without punctuation, including version numbers such as "six point two".
"Can you", "could you", "would you" and "please" are accepted around the request, and "using" works like "with".
Ambiguous or unavailable names fail before a task is created. The syntax applies only to the current request. Ordinary messages
keep the existing routing behavior. Agents use `orchestrator_send` with `analysis: { provider, model? }`; the same
options are available on `orchestrator:send` through the shared dispatcher and CLI. This selects an agent provider,
not a particular MCP tool or skill.

The router still finds the Project, but cannot turn an explicit analysis into an assistant lookup, a follow-up or a
coding task. The analysis runs in its own task Chat with the Agent finished outcome, without changing the owner's
default outcome or roles. It reads and reports there; concrete, actionable findings within the requested scope go to
small execution tasks through `orchestrator_send({ prompt, execution: true })`, omitting `analysis` and `replyTo`.
Each prompt carries the Project, exact locations, proposed change, verification and small PR scope. The agent checks
existing tasks first to avoid dispatching the same work again. Pure questions (including "how does X work?" and "what
is missing?") and explicit report-only requests stay answer-only, even when the answer suggests improvements. The
assistant and analyzer runner share this handoff policy; no completion-text heuristic starts tasks.

`execution: true` forces a new task even if the router proposes an answer, a run or a follow-up to the analysis Chat.
It cannot be combined with an analysis selection, a direct-provider command or `replyTo`. The option is shared by MCP,
the dispatcher and CLI; desktop and phone receive ordinary task cards and Chat status updates. Execution tasks keep
the owner's normal outcome, permission mode, start delay and manual-start setting. The execution flag survives saved
state and placement on another computer. Merging, deploying and publishing still need approval.

MCP execution handoffs carry a snapshot of the calling connection's Project grant and the caller's live permission
mode (Ask for outside clients). The registry and host supply it through command context, never tool arguments.
Angelo caps its configured task mode at that permission ceiling and stores the grant with the task. Local starts,
reroutes and remote placement reject Projects outside it before creating a Worktree or Chat. A remote receiver must
advertise `executionGrants`; the sender narrows the grant to the matching Project there, and the receiver enforces it
again. Older receivers are skipped. Returning a remote task to this computer retains the original local grant.
Every `orchestrator_send` from an agent in a Chat carries that grant, with or without `execution`, so a request Angelo
turns into a task never runs above the calling Chat's mode or outside its Projects; a reply to an existing task that
runs beyond them is refused. Outside clients keep their configured allowance for plain requests.
An agent's `orchestrator_send` with `execution: true` waits until Angelo has placed the task (`access.cjs` gates
routing, the start window and the start itself). When the router picks a Project outside the grant, the task waits at
the `access` step ("Waiting for approval in the Chat that sent it…" on desktop and phone) while the calling Chat shows
a project-access card. Allow widens that task's grant to the Project and the same task goes on, without another
dispatch; a decline, a card closed by the end of the calling turn, or any other failure before the start fails the task
and the tool answers "The task did not start: …". Full-permission callers aren't asked, as with other out-of-scope
management tools. Outside clients have no Chat to ask in, so their handoffs still fail closed. A raised permission mode
is never approved here. `requestId` dedupes retries: the call keys the task by caller, request and prompt, so a retry
returns the existing task, joins one still being placed, or restarts one that failed before its Chat got a message, and
never dispatches a second. Changing Angelo's defaults or the owner picking a different Project later does not expand an
existing handoff's grant.

These instructions are not a permission sandbox: the analysis keeps the owner's configured permission mode. Replies
within it keep the analysis and handoff instructions. A reply carrying a new analysis choice starts a new task.

The selection is stored on the task, separate from the router's role. Project selection, rerouting, restarts and
handoff to another computer preserve it. Models are checked again on the destination before creating a Chat.
Computers that don't advertise `analysisSelection` cannot receive these requests; they stay on a compatible computer.
A first-turn usage limit can move an analysis to another account for its selected provider and model.

## Routines

An Angelo Routine is a Routine whose target is `{ kind: "orchestrator" }` instead of a Project: each Run becomes a
new task, so Angelo picks the Project, role, model, account and computer the way it does for the owner's own
messages. It uses the same store, scheduler and Linear poller as Project Routines (docs/routines.md): a schedule, a Linear
event (assigned, label added, state change, comment) or a webhook starts a Run. The owner makes them in Angelo's
Routines view on desktop (Chat | Board | Routines), which opens the Routines page filtered to these Routines; the phone's
Angelo menu opens the same filtered list to watch, run, pause and delete them. Settings › Routines lists them with the
rest. In the desktop's Routine form they are Each Run › Angelo task; agents pass `projectWorkspace: "orchestrator"` to `routine_create`.

A Run calls `sendFromRoutine` (`task-send.cjs`), never `send`: the prompt, filled in like a Project Run's first message
(`routines/orchestrator-runs.cjs`), always becomes a task. When the router answers with a chat, a lookup, a run or a
follow-up, `routineTask` in `task-flow.cjs` turns it into a task in the Project it named, so a scheduled prompt never ends
as a reply nobody reads. The message and the task keep `routine` (its id and name; the task also its Run), the thread
shows "Routine · name" over the message, and the owner's memory doesn't learn from it. The Run finishes Acted with the
task's id as soon as the task exists; the task's own Chat does the work, and the Run row shows the task's title and opens
its Chat. A Run fails while Angelo is off, and three failed Runs in a row pause the Routine.

A comment Routine for Angelo starts a task for every new comment the filters match, linked Chat or not; a
Project comment Routine still only reaches an issue that has a Chat. Angelo chooses the model from its roles,
so these Routines keep only a permission mode, which the task runs in, and never retry on a fallback model.

An Angelo Routine an agent created (`createdBy` an agent's Chat) runs each task within that Chat's Projects and permission
mode at Run time (`routineGrant`), capped again by the Routine's own mode, so scheduling one never widens what the agent
could do itself. Only the Chat that created it sees it in `routine_list` and can change, run or delete it; the owner's
Angelo Routines are not reachable from Project Chats' tools at all.

The Routines are this computer's: Angelo registers with Routines once it starts (`useOrchestrator`). On the
phone, the Routines view lists the connected computer's, even when Angelo's home is another computer.

## Computers

With Use other computers on and Drive other computers on (Settings › Phone & sharing), the host asks each paired computer
for `orchestrator:capacity` (CPU, free memory, busy Chats, Projects by Git origin) and, when another computer has the same
Project with more room, starts it there with `orchestrator:start-here`. Only computers online now are asked, unless the
message names one: waking an offline computer costs its full 4 s timeout on every start. The local task keeps `remoteComputerId` and
`remoteTaskId`; Move to sidebar and Undo go to that computer. That computer's own Angelo settings decide its autopilot.

Files the task names outrank room (`referenced-files.cjs`). An absolute, `~/` or drive-letter path in the message or
brief only exists on some computers, and its agent can't open a file that isn't there. A path may hold spaces
("Application Support"), so each unquoted mention becomes its possible paths: every end at a word with a separator or
the word after one, up to where the next path starts. A quoted path is taken whole. The host asks only computers that
can take the task (`orchestrator:files:held`, after `orchestrator:capacity`), sending those paths, not the rest of the
sentence; a file counts as held where any of its paths exists. The task runs where the most of the files are, then
where there's the most room, and its computer reason says which. When this computer holds them all, no one is asked.
A named computer, this one included, loses to one that holds files it lacks. Computers set to Manual or Never only win
when named. With Use other computers off, only a named computer is asked and files never move the task to one that
wasn't named; with no name, its reason says a file isn't here. Files aren't copied between computers, since a capture
folder can be hundreds of megabytes. A computer too old to answer counts as holding none.

## Completion

Settings › Church › Angelo › Starting tasks sets the required outcome for new tasks: **PR created** (the default),
**PR merged**, or **Agent finished** for requests that need no PR. Each task records the selection when sent, before
routing, so later settings edits, rerouting, account fallback and placement on another computer cannot change its
requirement. The receiving computer keeps the sender's outcome while using its own autopilot settings. Agents can
change the default through `orchestrator_outcome`, backed by `orchestrator:settings:save` like both Settings screens.

Starting tasks › Permission mode sets the mode new task Chats run in: Ask, Auto or Full, or **Same as new Chats** (the
default), which takes the sending device's default and Auto when an agent sends. `send` resolves it once, so a task
placed on another computer keeps the sender's mode. There is no MCP tool for it: an agent must not raise the mode of
the tasks it starts.

Every provider receives the outcome in its task prompt. The board verifies PR state through the host's GitHub reads;
a URL in a reply alone is insufficient. Ending a turn cannot bypass a PR requirement: missing PR evidence puts
finished work in Needs you, an open PR satisfies PR created but stays In review for PR merged, and a closed, unmerged
PR needs attention. Marking the task's Chat Done accepts it as it is, for work that turned out to need no PR. Tasks
saved before outcomes existed count as Agent finished, so upgrading doesn't move them. Running work, background tasks, approvals, failed turns and stopped turns take
precedence over completion. PR merged still requires the owner's approval.

When approval is the last step, a Chat calls `request_merge_approval` with the PR URL. Its ordinary pending approval
appears in the Chat and, for an Angelo task, in Needs you. The tool waits in every permission mode. Autopilot and
`chat_respond` cannot answer. The PR's head repository and branch must match a Chat Worktree's push URL for
`origin` and its checked-out branch. The host uses the same readiness check as Angelo's Babysit tray. Approve and merge rechecks GitHub, including review threads, before requesting a squash
merge pinned to the displayed commit. GitHub accepts a head condition only, so a concurrent retarget after the
last check can still change the destination. The tool reports the result to the same turn. Only the explicit
Approve and merge action counts. A generic Allow from an older client cannot approve it. Not now leaves the PR
open. Stop cancels the request until the host sends it to GitHub. After that, check the PR for the result.

A board column derived from a merged PR is not a Done mark, so without one the Chat, its Worktree and its branch stayed
forever. The task sweep (`task-sweep.cjs` `doneOnMerge`) marks a task Chat Done, dated at the last merge, once all its
PRs are read (in batches of 60), none is open and one merged, its last turn completed and nothing runs or waits in the background (an advisor
asking for approval included), every open Subchat Done would take along completed and is idle too, and its Worktree holds nothing the merges lack (`mergedClean`: nothing
uncommitted, every commit pushed or under a merged PR's `headRefOid`, since a squash merge leaves the branch's commits on no
branch and GitHub deletes the remote one). The task remembers those PRs in `mergedDone`, so a Chat the owner reopens stays
open until another PR merges. From there the Done retention runs as for any Done Chat: the task leaves the board, and the
Done sweep archives the Chat and retires its Worktree through `chat-worktree-retire.cjs`, the path Routine Runs use. The
Chat moves to the Project folder with `formerWorktree`, transcript and PR links intact, findable in search with Archived
on; the Worktree and its `milagre/` branch go. The move applies only if no Chat there changed since the check, and the
removal never passes `--force`, so a file saved meanwhile keeps the Worktree. A Worktree with uncommitted work, an
unpushed commit no merged PR includes, or an open PR from its branch stays.

A turn that ends in prose can't say whether the work is finished, so a task's agent says it is blocked with the
`task_blocked` milagre tool, which only task Chats get (every provider; the task prompt tells it when). It stores
`session.orchestrator.blocked = { reason, at }` on the task Chat, not on the task, so a board reading the Chat from another
computer sees it too. While it is set the task waits in Needs you with "Blocked: reason" on its card and in the sidebar's
Angelo row (tooltip on desktop, subtitle on the phone), and the Done sweep leaves it alone. The next turn's
`turn-started` clears it; marking the Chat Done accepts the task as it is. Pending approvals, questions and secrets
(questions with `secret`) already hold a task in Needs you without the tool.

A task whose Chat offered designs to choose from waits on that pick, not on a PR it can't open yet. The host's Chat
summary keeps `designOptions` (`design-choice.mjs`): the ids and titles of two or more designs in one group that
`design_show` or `design_apply` showed since the last "I chose …" message. A choice clears them; taking it back brings
back the options that choice cleared, not every design the Chat ever showed. A revision of the chosen design is the
agent going on from it, not a new option. While a finished task without a PR has options, it waits in Needs you
whatever its outcome (`boardColumn` `picking`), and its card reads "Pick a design" with the options instead of "no PR
verified". When the agent also said `task_blocked`, its reason replaces the generic line on the card, beside the
options. The composer's card and the sidebar's waiting panel on desktop show the options as thumbnails, and the phone's
composer card as chips, matched to the Chat's designs by id and each opening the task Chat on that design, so the owner
sees what to do without opening the Chat first.

Tasks saved before this setting existed require PR created, so a reply without a verified PR no longer appears Done.
Without available PR evidence (including an unavailable computer), the board cannot infer successful completion.

## Autopilot

`orchestrator/autopilot.cjs` watches approvals and questions in task Chats and Routine Run Chats, and the approval steps of
flow Runs (`routines/flow-autopilot.cjs` hooks the flow's "waits for you" notice). In a Run, anything about design or UI waits
for the owner (`isDesignDecision`, then the router model's `design` verdict), so a flow only stops on taste and on what can't
be undone. A planned flow approval shows on the step until it lands; the step then says "Approved by autopilot". Anything `isIrreversible` (merging,
pushing to main or with force, deleting, deploying, publishing, paying, messaging someone) always waits for the owner.
Otherwise confidence and the owner's trust for that kind of decision pick: answer now, answer after the veto window, or ask.
A question is answered only with its listed options. The owner stepping in during the veto window cancels the answer and
counts as a correction; corrections weigh three times an answer in `trustScore`.

## Owner memory

The first run reads Claude Code, Codex, Antigravity and Kiro instruction and memory files on this computer and has the router
model keep durable notes; without a model it keeps bullet rules that say always, never, must or prefer. The owner can untick,
delete, read again or forget. Memory syncs across paired computers by `orchestrator:memory:merge`: the copy with the newer
`updatedAt` wins on both sides, so two computers editing at once keep the later one.

It also learns as the owner talks to it (`memory-learn.cjs`, Settings › Angelo › Memory › Learn from the
conversation, on by default). After each message has been answered, the router model reads it with the last lines of the
conversation and the notes, and adds, rewrites or drops notes: preferences, decisions, conventions and facts about a
Project, never requests, bug reports, answers to one task's question or secrets. A note said about one Project carries that
Project's path and holds only there; the rest hold for all work. Learned notes (source "Conversation") survive Read again.
It learns quietly, like a chat bot's memory: nothing shows in the thread, and the owner sees and edits the notes, with their
Project, in Settings › Memory. The
router reads the newest 60 notes, each tagged with its Project, and a task's agent gets its Project's learned notes and the
global ones in `<developer_memory>`. A message that only states a preference is a chat ("I'll keep that in mind"), not a
task. `scripts/orchestrator-eval --learn` grades what it keeps; change the learning prompt only with it.

## Babysitting sidebar Chats' PRs

Babysit PRs (`babysit-watch.cjs`) gives a Chat that runs `gh pr create` a pull-request Routine. A task Chat still on the board gets one even with Babysit PRs off, unless Settings › Angelo › Babysitting › Babysit PRs from Angelo's tasks is off; its passes run in the task Chat as before.

With Settings › Angelo › Stepping into Chats › Babysit PRs from sidebar Chats on (off by default), a sidebar Chat's PR goes to Angelo instead (`routines/angelo-babysit.cjs`). This setting applies when the watch is created. Turning it off leaves each existing watch, its runner and any saved retry in place. The runner still uses the origin Chat’s permission mode and the Project’s memory if Use my memory is on. To hold a watch, open the tray above the composer and choose Pause. While paused, the tray keeps any pending question or approval visible alongside Resume and Stop watching. To end it and cancel the runner’s saved retries, choose Stop watching while Angelo is asking for permission, after pausing or when the PR is ready. Dismiss only hides a finished watch.

The scheduler asks Angelo for a plan on each pass and sends the pass to Angelo's own runner Chat: a hidden Routine-run Chat in the same Worktree, made on the first pass with the origin's provider, model and permission mode, so the Chat that opened the PR stays quiet. Take over decides when: When the Chat is idle defers a pass while the origin is busy, Ask once per PR holds the first pass until the owner accepts for that PR (Not now hands the PR back to the Chat for good), and Right away reports the PR update directly under Left alone while the owner works in the origin. The host does this without starting an agent because a report-only prompt cannot prevent local edits. An origin send blocks new passes during preparation. The host validates and saves a new send, then checks that any continuation is still valid before asking a running pass to stop. The watch, consent and runner belong to one Chat and one PR. Watches that share a Worktree wait for the current pass to finish, including while its runner waits for an answer. Changing either requires a new watch. Pause holds new passes and saved usage-limit continuations. It lets a running turn finish. After Resume, a saved continuation can run at the next reset check if it is still eligible. A completed watch still allows a manual follow-up in its runner. Only guarded runner turns contribute to pass history. When a runner asks a question, requests approval or fails, the host wakes the origin and its snoozed ancestors. Removing the watch blocks new passes and checks the Project's Chat records for every runner owned by the watch, even if the tray lost its binding. It waits for any runner creation already committing, stops the runners, holds their ordinary queues and cancels their usage-limit continuations before releasing them. If a new runner never received a message, Stop watching archives it before removing the watch unless the owner kept it. A restart cannot start the held messages without an owner action. Handing the PR back holds passes until the owner resumes or finishes a turn in the origin. While the runner stops, the latest hand-back or resume takes effect once the stop finishes. Left alone shows the update from an interrupted pass so the owner can check for partial work before trying again. Link Chats and hosts with Angelo off keep the old behaviour.

Each pass's prompt adds Angelo's role, its memory for the Project (Use my memory) and a request to end the reply with `Fixed:`, `Answered:` and `Left alone:` lines. When the runner's turn ends, those lines become the tray's history. Angelo's state per Routine (mode, runner, history, how it ended) lives in `babysit-angelo.json` beside `routines.json`, while the Routine itself records that Angelo owns it. Missing or invalid bindings require fresh consent for live watches. The Routine supplies the missing end state for finished watches. A green completion still needs a fresh readiness check. The host preserves malformed bindings in a backup before replacing them. If it cannot read or parse the file, it leaves the file untouched and blocks changes to Angelo watches until the file is restored and the host restarts. A pause, failure or host restart during runner setup requeues the PR change. The host records the destination Chat before sending. After that point, restart recovery cannot rule out side effects and leaves the update in the tray for the owner. Both reset and account-switch retries require a matching watch and Chat owner. Before automatically switching the Project account or cancelling other Chats' retries, the host checks that the runner still has permission to continue. They use the origin's current permission mode, and a change to that mode invalidates a pending launch. During reset startup the Chat keeps the retry alongside its staged message. Angelo records the pending send ID before the Chat is saved and clears it at the provider's final check. If clearing the ID fails, the host rolls back staging for another attempt. A restart can undo staging only while that ID still matches. Once cleared, the provider may have started work, so the host cannot safely replay the retry.

A store with Angelo watches uses version 2. Older hosts see an empty, read-only store, but they can still resume work saved in a runner Chat. A finished Run or paused watch is insufficient for a downgrade.

Before starting an older host, finish active Runs and clear any queued or interrupted work in the runners. Close the current host and keep it closed through the switch. Back up the host data directory, including `routines.json`, `babysit-angelo.json`, `accounts/accounts.json` and `links/`. Older hosts can resume a retry that belongs to a previous Account assignment. Run `node scripts/export-routines-v1.cjs --check-accounts /path/to/host-data` against the original directory even for version 1 or a host with no watches. It checks Account scopes, registered and recent Projects, Routine targets, the Chats home and saved Link directories even when the Account file is missing. For a custom Chats home, set `MILAGRE_CHATS_HOME` to that directory. An unused Link or an accessible Project can have no saved Chats. If `chats.db` still holds Chat data but `coordination.json` is missing, restore the matching file before downgrading. Cancel a retry from an earlier assignment and save in the current host before checking again.

Even a retry for the current assignment blocks downgrade if it depends on an assignment ID. An older host can drop those IDs when it saves any Account edit. On upgrade the missing ID would cancel the retry. To keep the work, let the retry finish on the current host. Otherwise cancel it and save. Close the host and repeat the check.

For a version 2 store, run `node scripts/export-routines-v1.cjs /path/to/routines.json /path/to/new-copy.json` from this checkout on the same computer, with the Projects accessible. Use the original Routine store in the host data directory so the exporter can repeat the Account check. It reads the runner bindings, Run history and saved Project Chats, including those of completed watches. It refuses to write a copy if it cannot verify the bindings or finds a saved continuation or queued work. It never edits the Chats.

If verification fails, stay on the current host and restore any missing data. Before removing the watch, clear queued messages and interrupted work in every runner, including held messages. Removing a watch cancels usage-limit retries but leaves queued messages intact and can hide them from the exporter. If you cannot verify that the runners are clear, keep the watch and do not downgrade. Once the work is clear, close the host and repeat the check. Removing the last Angelo watch saves version 1 directly. Otherwise use the verified copy as `routines.json` for the older host. The exporter publishes the copy only after the write succeeds. It requires a destination on a filesystem that supports hard links and never overwrites a file. The copy ends the remaining Angelo watches and preserves unrelated Routines and their queues, including PRs handed back with Not now. Keep `babysit-angelo.json` with the store. On upgrade, retired watches stay out of the tray. A later export checks their saved runners again while the completed Routines are still present.

The origin shows it as a tray above the composer, desktop and phone, read with `babysit:status` and refreshed on `babysit:changed` (the `routines` live signal on the phone). The row says what Angelo is on; it opens upward into what needs the owner (Angelo's questions and approvals, answered from the tray), the ready card with Merge (a second click confirms, squash) and the passes grouped by what they did. Angelo notifies once when the tray can offer Merge. A green stop ends passes. The tray keeps reading GitHub until dismissal, closure or merge, including after a restart. Confirmation checks the head, update time, review decision and GitHub’s mergeable status (clean or subject to pre-receive hooks) on each page of review threads. GitHub pins the merge to the displayed commit. GitHub’s merge endpoint can require the displayed head SHA, but checks, reviews and threads can change between the final read and the write. To enforce these conditions at merge time, require checks, approvals and resolved conversations in branch rules that the host account cannot bypass. If GitHub merges and the local save fails, both clients refresh and the completed watch retries the save without another merge. Phone answers require the sealed channel or loopback. Learn from babysitting (off by default) adds Project notes from accepted answers. Review suggestions stay disabled until the owner enables them. Neither source edits or removes existing notes.

## Angelo or a Worktree Chat

```mermaid
flowchart TD
  start([Something to do]) --> mid{Did it come up inside another Chat?}
  mid -- yes --> mention["Type @Angelo in that Chat"]
  mid -- no --> steer{Will you steer it turn by turn?<br/>design, review, exploring}
  steer -- yes --> chat["Worktree Chat"]
  steer -- no --> branch{Does it continue a branch<br/>you're already on?}
  branch -- yes --> chat
  branch -- no --> careful{Does it touch production data,<br/>credentials or money?}
  careful -- yes --> chat
  careful -- no --> orch["Angelo box"]
  mention --> orch
  orch --> board["Board: autopilot takes the safe asks,<br/>anything irreversible waits in Needs you"]
  board --> grows{Turned into long work?}
  grows -- yes --> move["Move to sidebar"] --> chat
  grows -- no --> done([Done when its outcome is met; In review while awaiting merge])
```

Use Angelo for self-contained work you hand off and check later; open a Chat in the Project's Worktree for work
you steer, that builds on a branch, or that you want to approve step by step.
