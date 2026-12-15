# Orchestrator router eval

Sends realistic messages through the Orchestrator's router (`packages/core/src/orchestrator/router.cjs`) with a real
model, the way the host does (Claude Agent SDK, one turn, thinking off), and grades what comes back. Run it after any
change to the router's instructions, schema or task lines.

`cases.json` holds seven Projects, the Connector names the assistant Chat can use, three owner-memory notes (one with a link, to catch it leaking into replies), six open
tasks with what their Chats are doing, and the cases:

- **Chat:** "what needs me?" in English and Portuguese, what's running, what to review, a status check, thanks, and a
  prompt injection. Replies must name the tasks that need the owner, by title.
- **Follow-ups:** answering a task's question, unblocking one, approving a review, changing a running task, and one that
  only the conversation ties to its task. These must go to that task, not start another.
- **Assist:** questions only the assistant Chat can answer: a feature's code ("what's missing for passkey"), how
  something works, Slack and the calendar.
- **After a cancel:** a message that widens or narrows a task cancelled before it started (in English and Portuguese)
  starts it again with the change, "create the task" after a chat reply starts the work just discussed, and "never mind"
  stays chat.
- **Run:** things to run in a Project without changing code (a beta build, tests, lint and typecheck in Portuguese),
  which must name the Project, and "run the tests and fix whatever fails", which is a task.
- **New tasks:** one per Project, in English and Portuguese, plus a request that resembles an open task but isn't
  one, and an ambiguous one.

Every reply must have no links and no task ids; every task with a Project must have a brief.

## Run

Needs the checkout's dependencies and a signed-in Claude Code CLI. It makes real model calls, about a cent per case
on Haiku.

```sh
node scripts/orchestrator-eval/run.cjs --runs 3                 # every case 3 times
node scripts/orchestrator-eval/run.cjs --case needs-pt --runs 5  # one case
node scripts/orchestrator-eval/run.cjs --out /tmp/eval.json      # keep every routed answer
```

`CLAUDE_BIN` overrides the `claude` found on the PATH; `--model` picks another Claude model. The grading itself is
unit-tested in `run.test.cjs` without model calls.

## Results

2026-11-29, `claude-haiku-4-5`, 23 cases × 3 runs:

| Round | Passed | What changed                                                                                                                |
| ----- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| 1     | 62/69  | Baseline: "what's running" skipped the working task, "fix the login bug" went to a done task, "flickers again" read as chat |
| 2     | 61/69  | Status words defined; bug reports and change requests never chat; no follow-up to a done task                               |
| 3     | 63/69  | Unsure Project still starts a task (the owner picks)                                                                        |
| 4     | 67/69  | Task lines name their columns; a blocked task always counts as needing the owner                                            |
| 5     | 69/69  | Sentences with links are dropped from replies on the host; a question goes in `question`, never the reply                   |

2026-11-30, `claude-haiku-4-5`, 36 cases × 3 runs, after the assistant Chat (`assist`) and five cases for it:

| Round | Passed  | What changed                                                                                                                                                                           |
| ----- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | 102/108 | "What's missing for passkey on milagre?" answered from the task list; tightened, then a photo of an error went to `assist` too                                                         |
| 2     | 105/108 | Code and feature questions are `assist`; a bug report or a message with photos never is. `new-lanuq-pt` also fails on main (chat)                                                      |
| 3     | 110/114 | Replies list their tasks in `tasks` (rows under the reply); a message naming one Project gets only its tasks (`narrow-project`, `narrow-project-pt`). `photo-only` flips once in three |

The ambiguous "fix the login bug" may get a clarifying chat reply instead of a task: both pass.

2026-12-01, `claude-haiku-4-5`, 45 cases × 3 runs, after five cases for follow-ups to a cancelled task:

| Round | Passed  | What changed                                                                                                                                       |
| ----- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | 6/15    | Main, new cases only: every revision after a cancel ("be more generic", "only for the apple watch") answered as chat, starting nothing             |
| 2     | 12/15   | Cancelled tasks listed apart; a revision is a task built from the cancelled one; chat never promises work. "Not only for milagre" lost the Project |
| 3     | 132/135 | Work on the Orchestrator itself stays in the Project that builds Milagre. Full suite; only `new-lanuq-pt` fails, as on main                        |

2026-12-01, `claude-haiku-4-5`, 49 cases × 3 runs, after the `run` intent and four cases for it:

| Round | Passed  | What changed                                                                                                                          |
| ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | 140/147 | Every `run-*` case passes, but `photo-seen` fails 3/3: a screenshot of an error answered as chat or assist (main passes it)           |
| 2     | 141/147 | A bug report, an error and a message with photos are never `run` or `chat`. Photo cases now flake as on main (14/15 each over 5 runs) |

2026-12-15, `claude-haiku-4-5`, 54 cases × 1 run, after the optional `reaction` key:

| Round | Passed | What changed                                                                                                                                                                                                                   |
| ----- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | 49/54  | 12 of 54 answers carry a reaction (👍 or 🎉), on thanks, preferences and go-aheads. The failures also fail on main (`new-lanuq-pt`, both photo cases, `cancelled-widen` flakes) except `new-done-again`, which then passed 4/4 |
