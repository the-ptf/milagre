//! The open Chat's long transcript ("Fix Linux onboarding intro hang"): a Chat started from a Linear issue, a long
//! history to page through, every divider and card kind, every step kind and state, images and artifacts, and a
//! live turn waiting on an approval. Ids are `chat * 1000 + i`, oldest first, like [`super::fixture::alternating`].

use std::sync::Arc;

use super::chat::{AgentTask, Chat, ChatId, Millis, Outcome, StepKind, Subagent, SubagentStatus};
use super::message::{AnsweredQuestion, ArtifactRef, ChatContext, ChatMessage, ChatStep, DividerStatus, ImageAttachment, Role, StepStatus};
use super::provider::Provider;
use super::runs::AgentRun;
use super::{Checkpoint, MessageId};
use crate::logic::plan::{ChatPlan, ChatTask, Phase, PhaseEntry, TaskStatus};

const MINUTE: Millis = 60_000;

/// How many turns of generated history come before the scripted part.
const HISTORY_TURNS: usize = 60;

/// The shell command the live turn waits to run (the approval's command).
pub const LIVE_COMMAND: &str = "npm test -- --only test-onboarding";

const ASKS: [&str; 6] = [
    "Why does the sidebar jump when a Chat finishes?",
    "Run the unit tests and fix whatever fails.",
    "Make the approval buttons 28px like DESIGN.md says.",
    "Check the Linux CI logs for the onboarding job.",
    "Does the intro still wait on the login shell?",
    "Ship it.",
];

const REPLIES: [&str; 6] = [
    "Done. The draft is now stored per Chat in `drafts.ts`.",
    "All **412** unit tests pass.",
    "The row height changed when the running ring was replaced by the unread dot. Both are 8px now.",
    "The job times out after 300s in `onboarding.spec.ts`: the intro never gets the shell environment back.",
    "Yes. `readLoginShell` spawns `$SHELL -lic env` and waits for it without a timeout.",
    "Renamed. The old key is read once on startup and migrated, then removed.",
];

const EDIT_DIFF: &str = "--- a/apps/desktop/electron/shell-env.ts\n+++ b/apps/desktop/electron/shell-env.ts\n@@ -18,9 +18,14 @@ export async function readLoginShell(shell: string) {\n   const child = spawn(shell, ['-lic', 'env'], { stdio: ['ignore', 'pipe', 'pipe'] });\n-  const output = await collect(child.stdout);\n-  return parseEnv(output);\n+  const timer = setTimeout(() => child.kill('SIGTERM'), SHELL_TIMEOUT_MS);\n+  try {\n+    const output = await collect(child.stdout);\n+    return parseEnv(output);\n+  } finally {\n+    clearTimeout(timer);\n+  }\n }\n";

const ANSWER: &str = "The intro hangs because `readLoginShell` waits for an interactive login shell that never exits on \
some Linux setups (a `.bashrc` that starts `tmux` or `fish` as an interactive child).\n\n\
I added a 5 second timeout and a fallback to the process environment:\n\n\
```ts\nconst timer = setTimeout(() => child.kill('SIGTERM'), SHELL_TIMEOUT_MS);\n```\n\n\
Run the onboarding check to confirm:\n\n```sh\nnpm test -- --only test-onboarding\n```\n\n\
| Setup | Before | After |\n| --- | --- | --- |\n| bash + tmux | hangs | 5.0s, falls back |\n| zsh | 0.4s | 0.4s |\n| fish | hangs | 0.6s |\n";

fn step(id: String, kind: StepKind, title: &str, status: StepStatus) -> ChatStep {
    ChatStep { id: id.into(), kind: Some(kind), title: title.into(), status, offset: Some(0), ..ChatStep::default() }
}

fn image(id: &str, name: &str) -> ImageAttachment {
    ImageAttachment {
        id: id.into(),
        name: name.into(),
        path: Some(format!("/fixture/images/{name}").into()),
        data_url: None,
        source_path: None,
    }
}

struct Script {
    chat: ChatId,
    at: Millis,
    messages: Vec<ChatMessage>,
}

impl Script {
    fn next_id(&self) -> MessageId {
        self.chat * 1000 + self.messages.len() as u64
    }

    fn user(&mut self, body: &str) -> &mut ChatMessage {
        let id = self.next_id();
        self.messages.push(ChatMessage::text(id, self.chat, Role::User, body));
        self.messages.last_mut().expect("just pushed")
    }

    fn reply(&mut self, body: &str, steps: Vec<ChatStep>) -> &mut ChatMessage {
        let id = self.next_id();
        let mut reply = ChatMessage::text(id, self.chat, Role::Assistant, body);
        reply.outcome = Some(Outcome::Completed);
        reply.model = Some("claude-opus-5-5".into());
        reply.steps = steps;
        self.messages.push(reply);
        self.messages.last_mut().expect("just pushed")
    }

    fn sid(&self, n: usize) -> String {
        format!("step-{}-{n}", self.next_id())
    }

    fn timed(&self, mut step: ChatStep, start_s: i64, ms: u64) -> ChatStep {
        step.started_at = Some(self.at + start_s * 1000);
        step.ended_at = Some(self.at + start_s * 1000 + ms as i64);
        step.duration_ms = Some(ms);
        step
    }
}

fn history(script: &mut Script) {
    for turn in 0..HISTORY_TURNS {
        script.user(ASKS[turn % ASKS.len()]);
        let mut steps = Vec::new();
        if turn % 3 == 0 {
            let mut shell = step(script.sid(0), StepKind::Shell, "Ran `npm test -- --unit`", StepStatus::Done);
            shell.detail = Some("$ npm test -- --unit\n\n  412 passing (38s)".into());
            steps.push(script.timed(shell, 2, 38_000));
        }
        if turn % 4 == 1 {
            let mut read = step(script.sid(1), StepKind::Read, "Read `apps/desktop/electron/shell-env.ts`", StepStatus::Done);
            read.file = Some("apps/desktop/electron/shell-env.ts".into());
            steps.push(script.timed(read, 1, 120));
        }
        script.reply(REPLIES[turn % REPLIES.len()], steps);
    }
}

fn linear_start(script: &mut Script) {
    let first = script.user("Linux users report that the onboarding intro never finishes. Find out why and fix it.");
    first.context = Some(ChatContext::LinearIssue {
        key: "MIL-412".into(),
        title: "Onboarding intro hangs on Linux".into(),
        url: "https://linear.app/milagre/issue/MIL-412".into(),
        state: "In Progress".into(),
        note: Some("Moved to In Progress".into()),
    });
    let mut thinking = step(script.sid(0), StepKind::Thinking, "Thinking", StepStatus::Done);
    thinking.detail =
        Some("The intro waits on the shell environment before it shows the first step. On Linux the login shell may never exit.".into());
    let thinking = script.timed(thinking, 0, 13_000);
    let mut linear = step(script.sid(1), StepKind::Other, "get_issue MIL-412", StepStatus::Done);
    linear.source_name = Some("get_issue".into());
    linear.source_server = Some("linear".into());
    linear.input = Some("{ \"id\": \"MIL-412\" }".into());
    linear.summary = Some("Onboarding intro hangs on Linux · In Progress · 3 comments".into());
    let linear = script.timed(linear, 13, 900);
    let reads: Vec<ChatStep> =
        ["apps/desktop/electron/onboarding.ts", "apps/desktop/electron/shell-env.ts", "apps/desktop/app/src/onboarding/Intro.tsx"]
            .iter()
            .enumerate()
            .map(|(n, file)| {
                let mut read = step(script.sid(2 + n), StepKind::Read, &format!("Read `{file}`"), StepStatus::Done);
                read.file = Some((*file).into());
                script.timed(read, 14 + n as i64, 80)
            })
            .collect();
    let mut search = step(script.sid(5), StepKind::Search, "Searched for `readLoginShell`", StepStatus::Done);
    search.detail = Some("apps/desktop/electron/shell-env.ts:18\napps/desktop/electron/onboarding.ts:41".into());
    let search = script.timed(search, 17, 300);
    let mut steps = vec![thinking, linear];
    steps.extend(reads);
    steps.push(search);
    script.reply("The intro waits on `readLoginShell` before it draws anything, and that call has no timeout.", steps);
}

fn dividers(script: &mut Script) {
    let handoff = script.user("Continue on Codex.");
    handoff.context = Some(ChatContext::Handoff {
        from: Provider::Claude,
        to: Provider::Codex,
        from_model: Some("claude-opus-5-5".into()),
        to_model: Some("gpt-5.5-codex".into()),
        status: DividerStatus::Done,
    });
    script.reply("Picked up where Claude left off: the timeout goes in `shell-env.ts`.", Vec::new());
    let back = script.user("Back to Claude.");
    back.context = Some(ChatContext::Handoff {
        from: Provider::Codex,
        to: Provider::Claude,
        from_model: Some("gpt-5.5-codex".into()),
        to_model: Some("claude-opus-5-5".into()),
        status: DividerStatus::Done,
    });
    let compacted = script.user("Compact the Chat.");
    compacted.context = Some(ChatContext::Compaction {
        automatic: true,
        status: DividerStatus::Done,
        before: Some(182_000),
        after: Some(24_000),
        size: Some(200_000),
    });
    let reload = script.user("Reload the agent.");
    reload.context = Some(ChatContext::Reload);
}

fn edits(script: &mut Script) {
    script.user("Add the timeout and run the tests.");
    let mut edit = step(script.sid(0), StepKind::Edit, "Edited `apps/desktop/electron/shell-env.ts`", StepStatus::Done);
    edit.file = Some("apps/desktop/electron/shell-env.ts".into());
    edit.detail = Some(EDIT_DIFF.into());
    let edit = script.timed(edit, 0, 400);
    let mut failed = step(script.sid(1), StepKind::Shell, "Ran `npm test -- --only test-onboarding`", StepStatus::Failed);
    failed.detail = Some("$ npm test -- --only test-onboarding\n\n  1) onboarding intro\n     Error: Timeout of 300000ms exceeded".into());
    failed.note = Some("exited with code 1 after 4s".into());
    failed.error = Some("exited with code 1".into());
    let failed = script.timed(failed, 1, 4_000);
    let mut shell = step(script.sid(2), StepKind::Shell, "Ran `npm test -- --only test-onboarding`", StepStatus::Done);
    shell.detail =
        Some("$ npm test -- --only test-onboarding\n\n  onboarding intro\n    ✓ falls back after 5s (5012ms)\n\n  1 passing (6s)".into());
    let shell = script.timed(shell, 6, 6_000);
    script.reply("The first run still used the old build. After rebuilding, the onboarding check passes.", vec![edit, failed, shell]);
}

fn images(script: &mut Script) {
    let shot = script.user("Here is what the intro looks like on Fedora.");
    shot.images = vec![image("img-1", "fedora-intro.png"), image("img-2", "fedora-terminal.png")];
    shot.files = vec!["/home/you/logs/onboarding.log".into()];
    let mut viewed = Vec::new();
    for (n, name) in ["fedora-intro.png", "fedora-terminal.png"].iter().enumerate() {
        let mut view = step(script.sid(n), StepKind::Image, &format!("Viewed {name}"), StepStatus::Done);
        view.image_origin = Some("viewed".into());
        view.file = Some(format!("/fixture/images/{name}").into());
        view.source_file = Some((*name).into());
        viewed.push(view);
    }
    let mut made = step(script.sid(2), StepKind::Image, "Generated intro-flow.png", StepStatus::Done);
    made.file = Some("/fixture/images/intro-flow.png".into());
    viewed.push(made);
    let mut design = step(script.sid(3), StepKind::Artifact, "Showed the design Onboarding intro", StepStatus::Done);
    design.tool = Some("design_show".into());
    design.artifact = Some(ArtifactRef {
        id: "onboarding-intro".into(),
        version: 3,
        title: "Onboarding intro".into(),
        format: Some("design".into()),
        inline: false,
        height: None,
        group: Some("Onboarding".into()),
    });
    viewed.push(design);
    let mut page = step(script.sid(4), StepKind::Artifact, "Rendered Shell timeout report", StepStatus::Done);
    page.tool = Some("artifact_show".into());
    page.artifact = Some(ArtifactRef {
        id: "shell-timeout".into(),
        version: 1,
        title: "Shell timeout report".into(),
        format: Some("html".into()),
        inline: false,
        height: None,
        group: None,
    });
    viewed.push(page);
    script.reply("The spinner never stops because the terminal behind it waits for `tmux`. I drew the fixed flow.", viewed);
}

fn cards(script: &mut Script) {
    let action = script.user("Resolve the conflicts on pull request #1019.");
    action.context = Some(ChatContext::PullRequestAction {
        action: "conflicts".into(),
        pr: 1019,
        url: "https://github.com/the-ptf/milagre-ade/pull/1019".into(),
    });
    let mut merge = step(script.sid(0), StepKind::Shell, "Ran `git merge origin/main`", StepStatus::Done);
    merge.detail =
        Some("$ git merge origin/main\nAuto-merging apps/desktop/electron/shell-env.ts\nMerge made by the 'ort' strategy.".into());
    script.reply("Merged `main` into the branch and kept both changes in `shell-env.ts`.", vec![merge]);
    let report = script.user("Checked the three Linux setups: bash with tmux, zsh and fish all reach the first step.");
    report.context = Some(ChatContext::DelegationReport {
        delegation_id: "delegation-7".into(),
        from: Some("local:/fixture/ade#41".into()),
        from_label: "Linux QA".into(),
        status: "completed".into(),
    });
    let answered = script.user("Keep the fallback silent");
    answered.answered = vec![AnsweredQuestion {
        header: "Fallback".into(),
        question: "Should the intro say when it fell back to the process environment?".into(),
        answers: vec!["Keep the fallback silent".into()],
    }];
    script.reply("Kept it silent; the log still records the fallback.", Vec::new());
    script.user("Write the changelog entry.");
    let limit = script.reply("", Vec::new());
    limit.outcome = Some(Outcome::Failed);
    limit.context = Some(ChatContext::Limit {
        provider: Provider::Claude,
        account_id: Some("claude-default".into()),
        window: Some("five_hour".into()),
        resets_at: None,
        notice: None,
    });
    let switch = script.user("Write the changelog entry.");
    switch.context = Some(ChatContext::AccountSwitch { provider: Provider::Claude, label: "Work".into() });
    script.reply("Added under **Fixes**: the onboarding intro no longer hangs on Linux.", Vec::new());
    let reset = script.user("Limit reset");
    reset.context = Some(ChatContext::LimitReset);
    let linked = script.user("Linked to milagre-site");
    linked.context = Some(ChatContext::Other {
        kind: "worktree-linked".into(),
        raw: serde_json::json!({ "kind": "worktree-linked", "label": "milagre-site" }),
    });
    let restore = script.user("Restored files");
    restore.context = Some(ChatContext::Other {
        kind: "checkpoint-restore".into(),
        raw: serde_json::json!({ "kind": "checkpoint-restore", "prompt": "Add the timeout and run the tests." }),
    });
}

fn ending(script: &mut Script) {
    script.user("Why does the intro hang on Linux?");
    let mut setup = step(script.sid(0), StepKind::Setup, "Loaded 3 skills", StepStatus::Done);
    setup.note = Some("milagre-verify, simslim, rtk".into());
    let mut thinking = step(script.sid(1), StepKind::Thinking, "Thinking", StepStatus::Done);
    thinking.detail = Some("Summing up the cause and the fix.".into());
    let thinking = script.timed(thinking, 0, 4_000);
    script.reply(ANSWER, vec![setup, thinking]).credits = None;
    script.user("Is the fallback logged?");
    script.reply("Yes: once per launch, at warn level, with the shell that timed out.", Vec::new());
    script.user("Run the onboarding check again with the fresh build.");
}

/// Every message of the open Chat, oldest first. `first_at` is when its first message was sent.
pub fn messages(chat: ChatId, first_at: Millis) -> Vec<ChatMessage> {
    let mut script = Script { chat, at: first_at, messages: Vec::new() };
    linear_start(&mut script);
    history(&mut script);
    dividers(&mut script);
    edits(&mut script);
    images(&mut script);
    cards(&mut script);
    ending(&mut script);
    script.messages
}

/// How many messages [`messages`] makes.
pub fn len() -> usize {
    messages(0, 0).len()
}

/// The live turn of the open Chat: it thought, read two files, and waits to run [`LIVE_COMMAND`]; the approval
/// points at the running shell step so it draws inline.
pub fn live_run(mut run: AgentRun, now: Millis) -> AgentRun {
    let started = now - 2 * MINUTE;
    run.started_at = Some(started);
    run.text = "Rebuilt the desktop bundle. Running the onboarding check next.".into();
    let at = |s: i64| Some(started + s * 1000);
    let mut thinking = step("live-0".into(), StepKind::Thinking, "Thinking", StepStatus::Done);
    thinking.started_at = at(0);
    thinking.ended_at = at(4);
    thinking.duration_ms = Some(4_000);
    let mut read = step("live-1".into(), StepKind::Read, "Read `apps/desktop/electron/shell-env.ts`", StepStatus::Done);
    read.file = Some("apps/desktop/electron/shell-env.ts".into());
    read.started_at = at(5);
    read.ended_at = at(5);
    read.duration_ms = Some(500);
    let mut build = step("live-2".into(), StepKind::Shell, "Ran `npm run build:desktop`", StepStatus::Done);
    build.detail = Some("$ npm run build:desktop\n\nbuilt in 41.2s".into());
    build.started_at = at(6);
    build.ended_at = at(47);
    build.duration_ms = Some(41_200);
    let mut test = step("live-3".into(), StepKind::Shell, &format!("Run `{LIVE_COMMAND}`"), StepStatus::Running);
    test.started_at = at(50);
    test.input = Some(format!("{{ \"command\": \"{LIVE_COMMAND}\" }}").into());
    test.offset = Some(run.text.len());
    run.steps = vec![thinking, read, build, test];
    if let Some(approval) = run.approvals.first_mut() {
        approval.step_id = Some("live-3".into());
        approval.description = Some("Runs the onboarding check against the fresh build.".into());
    }
    run
}

/// The open Chat's plan, subagents and advisor.
pub fn decorate(chat: &mut Chat, now: Millis) {
    let task = |id: &str, title: &str, status| ChatTask::new(id, title, status);
    let mut verify = task("t4", "Verify on Linux", TaskStatus::Pending);
    verify.children = vec![
        task("t4a", "bash with tmux", TaskStatus::Completed),
        task("t4b", "zsh", TaskStatus::Completed),
        task("t4c", "fish", TaskStatus::Pending),
    ];
    let mut tests = task("t3", "Run the onboarding check", TaskStatus::InProgress);
    tests.active_form = Some("Running the onboarding check".into());
    chat.plan = Some(ChatPlan {
        tasks: vec![
            task("t1", "Find why the intro hangs", TaskStatus::Completed),
            task("t2", "Add a timeout to readLoginShell", TaskStatus::Completed),
            tests,
            verify,
        ],
        phases: vec![
            PhaseEntry { phase: Phase::Start, at: now - 90 * MINUTE },
            PhaseEntry { phase: Phase::Plan, at: now - 80 * MINUTE },
            PhaseEntry { phase: Phase::Build, at: now - 60 * MINUTE },
            PhaseEntry { phase: Phase::Test, at: now - 10 * MINUTE },
        ],
    });
    let agent = |id: &str, title: &str, status, started: i64| Subagent {
        id: id.into(),
        title: title.into(),
        status,
        started_at: now - started * MINUTE,
        updated_at: now,
        ..Subagent::default()
    };
    let mut explore = agent("agent-logs", "Search the onboarding logs", SubagentStatus::Running, 3);
    explore.agent_type = Some("Explore".into());
    explore.latest_activity = Some("Reading onboarding.log".into());
    explore.tasks = vec![AgentTask {
        id: "task-logs".into(),
        content: "Find the last line before the hang".into(),
        active_form: None,
        status: super::chat::TaskStatus::InProgress,
    }];
    let mut advisor = agent("advisor-review", "Review the timeout fix", SubagentStatus::Running, 2);
    advisor.source = Some("milagre-advisor".into());
    advisor.mode = Some("analysis".into());
    advisor.provider = Some(Provider::Codex);
    advisor.model = Some("gpt-5.5-codex".into());
    let mut done = agent("agent-ci", "Check the Linux CI job", SubagentStatus::Completed, 30);
    done.ended_at = Some(now - 25 * MINUTE);
    chat.subagents.extend([explore, advisor, done]);
}

/// The open Chat's undo points: the turns that changed files, newest first.
pub fn checkpoints(chat: ChatId, first_at: Millis) -> Vec<Checkpoint> {
    let all = messages(chat, first_at);
    let prompt_of = |text: &str| all.iter().find(|m| m.role == Role::User && m.body.as_ref() == text).map_or(chat * 1000, |m| m.id);
    let point = |id: &str, prompt: &str, minutes: i64, files: &[&str], added: u32, removed: u32| Checkpoint {
        id: id.into(),
        message_id: prompt_of(prompt),
        prompt: prompt.into(),
        at: first_at + minutes * MINUTE,
        files: files.iter().map(|f| Arc::<str>::from(*f)).collect(),
        added,
        removed,
        changed: files.len() as u32,
    };
    vec![
        point("cp-3", "Resolve the conflicts on pull request #1019.", 70, &["apps/desktop/electron/shell-env.ts"], 4, 2),
        point(
            "cp-2",
            "Add the timeout and run the tests.",
            60,
            &["apps/desktop/electron/shell-env.ts", "apps/desktop/electron/onboarding.ts"],
            9,
            2,
        ),
        point("cp-1", "Make the approval buttons 28px like DESIGN.md says.", 20, &["apps/desktop/app/src/chat/Approval.tsx"], 3, 3),
    ]
}
