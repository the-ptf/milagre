# Angelo analysis

An analysis request can name its provider and model in the same message. Desktop and phone send it to the same host parser; the task keeps that choice and asks for findings without a PR.

## Sub-features

- `analysis-command` selects a provider/model with `/analyze provider/model: question`.
- `analysis-spoken` accepts a model name in a sentence, including `Analyze with Codex 6.2 Astra: question`.
- `analysis-task` records the chosen model and the Agent finished outcome on its own task Chat.

## How to get to it (user POV)

- Settings > Church > Angelo > Turn on Angelo, then the Angelo row in the sidebar.
- The phone's Angelo conversation uses the same syntax.

## Driving it with verify-milagre

Preconditions:

- The baseline isolated desktop copy and a signed-in provider. The example below requires `gpt-6.2-astra` in `agent:models`.

- **Enable.** `node $V click '[data-update-settings]'`, wait for `[data-settings-search]`, click it and type `Angelo`. Click `[data-settings-result][data-index="0"]`, then `[data-orchestrator-settings-row]`. Click `Turn on Angelo` with `--role checkbox`, then `Close Settings`.
- **Open.** Click `[data-orchestrator-row]`. On first use, click `Skip tour`, then `Not now` on the memory import question. Wait for `[aria-label="Message Angelo"]` (the main composer's chip editor, not a textarea).
- **Send.** Click that field and type `/analyze codex/gpt-6.2-astra: Analyze the phrase "authentication requires proof of identity" for verify-project. Reply in one sentence. Do not use tools.` Take `shot analysis-before-send`, then `press Enter`.
- **Observe.** Wait until the conversation contains `Analyzing with codex`. Take `shot analysis-after-send`. `host orchestrator:read '[]'` must show the task's `analysis` and actual provider/model both as `codex` / `gpt-6.2-astra`, `outcome: "reply"` and `state: "started"`.
- **Confirm.** Read the task's session id from that snapshot, then `host chat:messages '["$PROJECT",<sessionId>]'`. The real provider's assistant message must answer the question.
- **Spoken wording.** Send `Analyze with Codex 6.2 Astra: For verify-project, explain why a password is a credential in one sentence. Do not use tools.` through the same composer. Confirm a second task uses the same model. This verifies transcribed text, not microphone recognition or a live call.
- **Stop.** `node $V stop` as soon as the evidence is recorded.

## Gotchas

- The composer opens `/` (Angelo's `/analyze`, then skills) and `@` (Projects, computers, a mentioned Project's files, Paradise, Browser) menus as you type. A menu closes at the next space, so typing a whole message and pressing Enter sends it; Enter while a menu is open picks its highlighted row.
- `press` sends named keys only; `End` is typed as text. Click the field to put the caret at the end.

- An unavailable model fails before making a task. Use the model ids returned by this run's `agent:models`, not a mock catalog.
- If several Projects exist and the request names none, the task asks for its Project before starting.
- Findings-only behavior is an instruction to the agent, not a separate permission sandbox.
- Phone and live microphone driving were not exercised in this recipe; the shared host and phone send-options tests cover transport.
