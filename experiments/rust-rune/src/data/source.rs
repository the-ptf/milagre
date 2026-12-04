//! [`DataSource`]: where the UI's data comes from. Read-only. [`super::FixtureSource`] implements it now; a
//! daemon client's adapter implements it later (the `experiments/rust-daemon-client` crate Chat #10904's team is
//! writing, speaking the protocol of `apps/daemon/src/client.cjs`: newline-framed JSON over the daemon's socket,
//! `{ v, id, method, args, pages }` out, `{ v, id, result | error | pages }` back, events pushed in between).
//!
//! Each method is one daemon method, named in its doc with the TypeScript type of its answer; the adapter decodes
//! that JSON into the domain types (each type's doc names its TypeScript source). A method on another computer goes
//! through `computers:invoke(id, method, args)`: the adapter does that when the `computer` argument is not
//! [`super::LOCAL`] or the scope key is qualified (`<computer>|<path>`), and qualifies the keys of the answer
//! (Chat keys in `chat:runs`) the way `daemon/computer-routing.cjs` does.
//!
//! Numbering, for the state store that will hold these answers (WP-05, `lib/state-events.ts`): every reply that
//! carries a scope's state carries its [`super::StateStamp`] (`version` +1 per send, `epoch` per host run); a
//! `project:state` event's patch applies when its `base` equals the held version in the same epoch, else the scope
//! is read again with [`DataSource::read_state`]. [`super::ChatRuns::seq`] is the runs sequence: an `agent:event`
//! with `seq` at or below it is already in the runs. Events themselves are not part of this trait yet.
//!
//! Every method returns a `Send` future, so the app can run it off the UI thread on any executor and land the
//! answer in its state. [`poll_once`] and [`now`] read a synchronous source (the fixture) without one.
//!
//! Errors are `anyhow::Error` carrying the daemon's message ("Open the Project before reading its messages."),
//! shown to the user as is.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use super::review::pr::{PrWrite, PullRequestDetail, RepoLabel};
use super::review::repo::{CommitResult, GeneratedText, GitChanges, OpenPrResult, PushResult};
use super::review::{DiffQuery, PrFileRef};
use super::{Action, AgentModels};
use super::{ActionReply, ChatAction, Checkpoint};
use super::{ChatId, ChatRuns, ComputerId, ComputersSnapshot, MessagePage, OpenProject, PageRequest, Project, PullRequestSnapshot};
use super::{HostWrite, NewChatRequest, OutgoingMessage, ScopeKey, Skill, StateRead, UsageSnapshot};
use crate::logic::diff::git::{DiffFileResult, DiffFilesResult, GitHistory};

/// A boxed `Send` future of a daemon call's result.
pub type DataFuture<T> = Pin<Box<dyn Future<Output = anyhow::Result<T>> + Send + 'static>>;

pub trait DataSource: Send + Sync + 'static {
    /// `computers:list` → `ComputersSnapshot`: this Mac's name and the computers it drives. Local only.
    fn computers(&self) -> DataFuture<ComputersSnapshot>;

    /// `project:recent` → `RecentProject[]` on `computer`, most recently opened first, hidden ones included (the
    /// lists leave them out). The Chats home is not in it; it comes from `chats:home`, folded in here as the last
    /// entry with [`super::ProjectKind::ChatsHome`] so a list reads one call per computer.
    fn recent_projects(&self, computer: ComputerId) -> DataFuture<Vec<Project>>;

    /// `project:current` → `OpenProject` with its stamp, or `None` when there is none yet (onboarding): the Project
    /// the window opens on (the last one, or the Chats home). Local only.
    fn current_project(&self) -> DataFuture<Option<OpenProject>>;

    /// `project:open [folder]` on `computer` → `OpenProject` with its stamp: opens a folder as a Project
    /// (registering it and putting it at the top of the recent list) and returns it with its state.
    fn open_project(&self, computer: ComputerId, folder: Arc<str>) -> DataFuture<OpenProject>;

    /// `project:read [path, { state }]` on `computer` → `OpenProject` with its stamp, or with `with_state: false`
    /// `ProjectRead`: the Project and the number of its last state, without the state.
    fn read_project(&self, computer: ComputerId, path: Arc<str>, with_state: bool) -> DataFuture<OpenProject>;

    /// `state:read [scope]` → `{ state, version, epoch }`: the whole lean state of an open Project or Link.
    fn read_state(&self, scope: ScopeKey) -> DataFuture<StateRead>;

    /// `chat:runs` on `computer` → `{ runs, seq }`: every turn streaming there, by Chat key.
    fn chat_runs(&self, computer: ComputerId) -> DataFuture<ChatRuns>;

    /// `chat:messages [scope, chatId, { before, turns, limit }]` → `{ messages, hasMore, total }`: one page of a
    /// Chat's messages, oldest first.
    fn chat_messages(&self, scope: ScopeKey, chat: ChatId, page: PageRequest) -> DataFuture<MessagePage>;

    /// `pull-requests:snapshot [projectPath]` → `PullRequestSnapshot`: the PRs the host's poll last found for a
    /// Project's Worktrees and the PRs its Chats name.
    fn pull_requests(&self, scope: ScopeKey) -> DataFuture<PullRequestSnapshot>;

    /// `usage:cached` on `computer` → `UsageSnapshot`: the last plan usage read, without reading again.
    fn cached_usage(&self, computer: ComputerId) -> DataFuture<UsageSnapshot>;

    /// `pr:detail [{ cwd, number }]` → `PullRequestDetail`: one PR with its checks, reviewers, files and threads.
    fn pr_detail(&self, cwd: Arc<str>, number: u32) -> DataFuture<PullRequestDetail> {
        not_read("pr:detail", &cwd, number)
    }

    /// `pr:diff-file [{ cwd, base, head, path, oldPath }]` → `DiffFileResult`: a PR's patch for one file.
    fn pr_diff_file(&self, cwd: Arc<str>, file: PrFileRef) -> DataFuture<DiffFileResult> {
        not_read("pr:diff-file", &cwd, file.path)
    }

    /// `pr:labels [{ cwd }]` → `RepoLabel[]`: the labels of the PR's repository, for the picker.
    fn pr_labels(&self, cwd: Arc<str>) -> DataFuture<Vec<RepoLabel>> {
        not_read("pr:labels", &cwd, "")
    }

    /// `pr:reviewer-candidates [{ cwd }]` → `string[]`: the logins a review can be requested from.
    fn pr_reviewer_candidates(&self, cwd: Arc<str>) -> DataFuture<Vec<String>> {
        not_read("pr:reviewer-candidates", &cwd, "")
    }

    /// A write to a PR (`pr:merge`, `pr:ready`, `pr:labels:set`, `pr:request-reviewers`, `pr:reply`, `pr:comment`,
    /// `pr:resolve-thread`, `pr:delete-comment`, `pr:submit-review`); the error says why GitHub refused it.
    fn pr_write(&self, cwd: Arc<str>, number: u32, write: PrWrite) -> DataFuture<()> {
        let _ = write;
        not_read("a PR write", &cwd, number)
    }

    /// `git:diff-files [{ cwd, mode, base, commit }]` → `DiffFilesResult`: a Worktree's changed files.
    fn diff_files(&self, cwd: Arc<str>, query: DiffQuery) -> DataFuture<DiffFilesResult> {
        not_read("git:diff-files", &cwd, format!("{:?}", query.mode))
    }

    /// `git:diff-file [{ cwd, mode, base, commit, path, oldPath }]` → `DiffFileResult`: one file's patch.
    fn diff_file(&self, cwd: Arc<str>, query: DiffQuery, path: String, old_path: Option<String>) -> DataFuture<DiffFileResult> {
        let _ = (query, old_path);
        not_read("git:diff-file", &cwd, path)
    }

    /// `git:history [{ cwd, base, recordedBase, limit }]` → `GitHistory`: the branch, its comparison base, the
    /// branches and up to `limit` commits (none at 0: the Files view reads only the base and branches).
    fn history(&self, cwd: Arc<str>, base: Option<String>, recorded: Option<String>, limit: u32) -> DataFuture<GitHistory> {
        let _ = (recorded, limit);
        not_read("git:history", &cwd, base.unwrap_or_default())
    }

    /// `git:changes [{ cwd }]` → `GitChanges`: what the "Commit and open PR" dialog can do in a folder.
    fn repo_changes(&self, cwd: Arc<str>) -> DataFuture<GitChanges> {
        not_read("git:changes", &cwd, "")
    }

    /// `git:generate [{ cwd }]` → `GitTextResult`: a commit message and PR text written from the diff.
    fn repo_generate(&self, cwd: Arc<str>) -> DataFuture<GeneratedText> {
        not_read("git:generate", &cwd, "")
    }

    /// `git:commit [{ cwd, message }]` → the short SHA or why it failed. A write.
    fn repo_commit(&self, cwd: Arc<str>, message: String) -> DataFuture<CommitResult> {
        let _ = message;
        not_read("git:commit", &cwd, "")
    }

    /// `git:push [{ cwd }]` → the branch and remote, or why it failed. A write.
    fn repo_push(&self, cwd: Arc<str>) -> DataFuture<PushResult> {
        not_read("git:push", &cwd, "")
    }

    /// `git:open-pr [{ cwd, title, body }]` → the PR's URL and number, or why it failed. A write.
    fn repo_open_pr(&self, cwd: Arc<str>, title: String, body: String) -> DataFuture<OpenPrResult> {
        let _ = (title, body);
        not_read("git:open-pr", &cwd, "")
    }

    /// The desktop's settings object (`AppSettings`, which Electron's renderer keeps in localStorage, with the
    /// daemon-owned parts `context:settings`, `done:settings` and `app-update:auto` folded in): only the keys that
    /// were saved; Settings fills in its defaults.
    fn read_settings(&self) -> DataFuture<super::SettingsMap>;

    /// Merges `patch` (whole top-level keys) into the settings and answers them all.
    fn save_settings(&self, patch: super::SettingsMap) -> DataFuture<super::SettingsMap>;

    /// `keybindings:read` on `computer` → `KeybindingsState`.
    fn read_keybindings(&self, computer: ComputerId) -> DataFuture<crate::logic::keybindings::KeybindingsState>;

    /// `keybindings:set-command [command, rules]` on `computer` → the file after the write.
    fn set_keybinding_command(
        &self,
        computer: ComputerId,
        command: String,
        rules: Vec<crate::logic::keybindings::rules::RuleDraft>,
    ) -> DataFuture<crate::logic::keybindings::KeybindingsState>;

    /// `keybindings:reset` on `computer` → the defaults.
    fn reset_keybindings(&self, computer: ComputerId) -> DataFuture<crate::logic::keybindings::KeybindingsState>;
    /// `project:files [projectPath]` → `string[]`: the Project's files by path, which `@` offers.
    fn project_files(&self, scope: ScopeKey) -> DataFuture<Vec<Arc<str>>>;

    /// `skills:list [projectPath]` → `SkillOption[]`: the skills `/` offers in that Project.
    fn skills(&self, scope: ScopeKey) -> DataFuture<Vec<Skill>>;

    /// The draft a Chat's composer kept (`chat-drafts.ts`), by Chat key.
    fn draft(&self, chat_key: Arc<str>) -> DataFuture<Option<Arc<str>>>;

    /// Keeps a Chat's draft; an empty one forgets it.
    fn save_draft(&self, chat_key: Arc<str>, text: Arc<str>) -> DataFuture<()>;

    /// `chat:send [scope, chatId, request]`: a message to a Chat, sent now, steering its turn, or queued.
    fn send_message(&self, scope: ScopeKey, chat: ChatId, message: OutgoingMessage) -> DataFuture<()>;

    /// `chat:send` without a Chat: starts a new Chat in a Project with its first message.
    fn start_chat(&self, request: NewChatRequest) -> DataFuture<()>;

    /// `agent:interrupt [scope, chatId]`: stops the Chat's turn.
    fn interrupt(&self, scope: ScopeKey, chat: ChatId) -> DataFuture<()>;

    /// `chat:queue-send [scope, chatId, id]`: sends a queued message now, steering the turn.
    fn send_queued_now(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()>;

    /// `chat:queue-remove [scope, chatId, id]`: drops a queued message.
    fn remove_queued(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()>;

    /// `agent:models [scope]` → `AgentModels`: each provider's reported models on the scope's computer.
    fn models(&self, scope: ScopeKey) -> DataFuture<AgentModels>;

    /// The composer's other writes ([`Action::Compact`], [`Action::PrAction`], [`Action::SideQuestion`],
    /// [`Action::Restore`]): `chat:send` with `compact` or a `prAction` context, `btw:ask`, `chat:update`.
    fn write(&self, action: Action) -> DataFuture<()>;

    /// One write to the host ([`HostWrite`] names each daemon method). A source that can't write answers an error.
    fn host_write(&self, write: HostWrite) -> DataFuture<()> {
        ready(Err(anyhow::anyhow!("This source can't write: {write:?}")))
    }

    /// Sends one Chat column request ([`ChatAction::method`] names the daemon method). A source that can't act
    /// answers with an error the column shows.
    fn act(&self, action: ChatAction) -> DataFuture<ActionReply> {
        ready(Err(anyhow::anyhow!("This computer can't {} yet.", action.method())))
    }

    /// `checkpoint:list [chatKey]` → `Checkpoint[]`: the turns of a Chat that changed files, newest first.
    fn checkpoints(&self, chat_key: String) -> DataFuture<Vec<Checkpoint>> {
        let _ = chat_key;
        ready(Ok(Vec::new()))
    }

    /// `pull-requests:review [projectPath, url]` → the number of open review threads on a PR (the review
    /// comments pill).
    fn review_threads(&self, scope: ScopeKey, url: Arc<str>) -> DataFuture<u32> {
        let _ = (scope, url);
        ready(Ok(0))
    }

    /// `terminal:profiles` on the Chat's computer → `TerminalProfiles`: the shells new Terminals can run.
    fn terminal_profiles(&self, chat: Arc<str>) -> DataFuture<super::terminal::TerminalProfiles> {
        let _ = chat;
        no_terminals()
    }

    /// `terminal:setShell [{ shell }]` → `TerminalProfiles`: the shell new Terminals run; `None` is Automatic.
    fn terminal_set_shell(&self, chat: Arc<str>, shell: Option<String>) -> DataFuture<super::terminal::TerminalProfiles> {
        let _ = (chat, shell);
        no_terminals()
    }

    /// `terminal:list [{ chatId }]` → the Chat's running Terminals.
    fn terminal_list(&self, chat: Arc<str>) -> DataFuture<Vec<super::terminal::TerminalInfo>> {
        let _ = chat;
        no_terminals()
    }

    /// `terminal:open [{ chatId, cwd, cols, rows, command }]` → `TerminalInfo`: a new shell in the Chat's Worktree.
    fn terminal_open(&self, request: super::terminal::OpenTerminal) -> DataFuture<super::terminal::TerminalInfo> {
        let _ = request;
        no_terminals()
    }

    /// `terminal:read [{ terminalId, after, limit }]` → `TerminalRead`: what the Terminal printed after `after`. The
    /// host holds the call until there is output or a few seconds pass.
    fn terminal_read(&self, chat: Arc<str>, id: Arc<str>, after: u64, limit: Option<u64>) -> DataFuture<super::terminal::TerminalRead> {
        let _ = (chat, id, after, limit);
        no_terminals()
    }

    /// `terminal:input [{ terminalId, data }]` → whether the shell took it.
    fn terminal_input(&self, chat: Arc<str>, id: Arc<str>, data: String) -> DataFuture<bool> {
        let _ = (chat, id, data);
        no_terminals()
    }

    /// `terminal:resize [{ terminalId, cols, rows }]`: the PTY's size in cells.
    fn terminal_resize(&self, chat: Arc<str>, id: Arc<str>, cols: u16, rows: u16) -> DataFuture<()> {
        let _ = (chat, id, cols, rows);
        no_terminals()
    }

    /// `terminal:close [{ terminalId }]`: ends the shell.
    fn terminal_close(&self, chat: Arc<str>, id: Arc<str>) -> DataFuture<()> {
        let _ = (chat, id);
        no_terminals()
    }

    /// Wakes the window after a call answered on another thread (the live source's long-polling Terminal reads).
    fn terminal_wake(&self) {}
}

fn not_read<T: Send + 'static>(method: &str, cwd: &str, what: impl std::fmt::Display) -> DataFuture<T> {
    ready(Err(anyhow::anyhow!("This window doesn't run {method} ({cwd} {what}).")))
}

fn no_terminals<T: Send + 'static>() -> DataFuture<T> {
    ready(Err(anyhow::anyhow!("This window can't open Terminals.")))
}

/// A future that is already done, for sources that answer synchronously (the fixture, tests).
pub fn ready<T: Send + 'static>(value: anyhow::Result<T>) -> DataFuture<T> {
    Box::pin(std::future::ready(value))
}

/// A future polled once: its answer, or the future to run on an executor.
pub enum Polled<T> {
    Ready(anyhow::Result<T>),
    Pending(DataFuture<T>),
}

/// Polls `future` once without an executor. A view uses it to show what a synchronous source (the fixture)
/// answers in its first frame, and spawns the future otherwise.
pub fn poll_once<T>(mut future: DataFuture<T>) -> Polled<T> {
    use std::task::{Context, Poll, Waker};
    match future.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(result) => Polled::Ready(result),
        Poll::Pending => Polled::Pending(future),
    }
}

/// The answer of a future that is ready at once (every [`super::FixtureSource`] future), without an executor.
/// Panics on a future that is still pending: use it only on sources that answer synchronously.
pub fn now<T>(future: DataFuture<T>) -> anyhow::Result<T> {
    match poll_once(future) {
        Polled::Ready(result) => result,
        Polled::Pending(_) => panic!("`data::now` on a future that is not ready: run it on an executor instead"),
    }
}
