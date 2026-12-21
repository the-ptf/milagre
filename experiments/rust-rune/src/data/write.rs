//! [`Write`]: every write a view asks the host for, sent through the one [`super::DataSource::write`]: the composer's
//! [`Action`]s, the sidebar's [`HostWrite`]s, the Chat column's [`ChatAction`]s, and the review panels' PR writes and
//! commit dialog steps ([`Write::Pr`], [`Write::Repo`]), each variant one daemon call
//! (named in its doc and by its `method`). The sidebar applies each change to its own copy of the data at once (the
//! desktop's optimistic update, held while the host catches up), then sends the write; an undo sends the opposite
//! write.
//!
//! [`super::FixtureSource`] records every write so a test reads what an action sent; the daemon adapter maps each
//! variant to its method.

use std::sync::Arc;

use super::review::pr::PrWrite;
use super::review::repo::{CommitResult, OpenPrResult, PushResult};
use super::{Action, ChatAction};

/// What a Chat patch changes (`chat:patch [scope, id, patch]`).
#[derive(Clone, Debug, PartialEq)]
pub enum ChatPatch {
    /// `title`: the new name; empty puts the generated one back.
    Title(String),
    /// `unread`.
    Unread(bool),
    /// `doneAt`: when it moved to Done, `None` for Reopen.
    DoneAt(Option<i64>),
    /// `snoozed_until`: when a Snoozed Chat wakes, `None` to wake it now.
    SnoozedUntil(Option<i64>),
    /// `parent: null`: a Subchat becomes a Chat of its own.
    Detach,
}

/// One end of a canvas Link: a Worktree of a Project, or the whole Project (`worktree_path` `None`).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct LinkEnd {
    pub project_id: String,
    pub worktree_path: Option<String>,
}

impl LinkEnd {
    pub fn worktree(project_id: &str, path: &str) -> Self {
        Self { project_id: project_id.into(), worktree_path: Some(path.into()) }
    }

    pub fn project(project_id: &str) -> Self {
        Self { project_id: project_id.into(), worktree_path: None }
    }
}

/// `ProjectLink`: a canvas Link between two ends, with the Chat mode `canvas:snapshot` describes on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanvasLink {
    pub id: String,
    pub a: LinkEnd,
    pub b: LinkEnd,
    /// `sharedChat`: the named Link and the Chat in it both Worktrees share.
    pub shared_chat: Option<super::SharedChat>,
    /// `chatModeTransition`: the mode a switch left unfinished.
    pub transition: Option<super::ChatMode>,
}

impl CanvasLink {
    /// A Link with separate Chats and no switch under way.
    pub fn new(id: impl Into<String>, a: LinkEnd, b: LinkEnd) -> CanvasLink {
        CanvasLink { id: id.into(), a, b, shared_chat: None, transition: None }
    }
}

/// One write. `chat` is the Chat key, `<scope>#<id>`.
#[derive(Clone, Debug, PartialEq)]
pub enum HostWrite {
    /// `chat:patch`.
    PatchChat { chat: String, patch: ChatPatch },
    /// `chat:reload`: the Chat's agent session starts again from its history.
    ReloadChat { chat: String },
    /// `chat:fork`: a new Chat in the same Worktree with this one's history.
    ForkChat { chat: String },
    /// `chat:delete` with `HIDE_ONLY`: hides the Chat; the host finishes it after the undo window.
    ArchiveChat { chat: String },
    /// `chat:undo-delete`: takes a deletion back inside its undo window.
    UnarchiveChat { chat: String },
    /// `milagre.chatPins`: this device's pin for a Chat, `None` unpins.
    Pin { chat: String, order: Option<f64> },
    /// `project:set-hidden`: a Project out of (or back in) the sidebar, by scope key.
    SetProjectHidden { scope: String, hidden: bool },
    /// Settings › Devices: a computer's Projects out of (or back in) the sidebar.
    SetComputerHidden { computer: String, hidden: bool },
    /// `milagre.chatRowShow`: which facts a row's second line carries, by `ChatRowField::id`.
    SetRowField { field: &'static str, shown: bool },
    /// `milagre.subchatsOpen`: a Subchat family opened or folded, by the parent's key.
    SetFamilyOpen { chat: String, open: bool },
    /// `project:add`: the Add Project dialog.
    AddProject,
    /// `chat:new`: a new Chat in the current Project.
    NewChat,
    /// Filters › Computers › Add computer: the pairing sheet.
    AddComputer,
    /// `chat:new` in a given Project, by scope key; `None` starts a Chat without a Project.
    NewChatIn { scope: Option<String> },
    /// `project:forget`: Remove Project, by scope key. Its files, Worktrees and saved Chats stay on disk.
    RemoveProject { scope: String },
    /// `canvas:link-add [a, b]`.
    AddLink { a: LinkEnd, b: LinkEnd },
    /// `canvas:link-remove`.
    RemoveLink { id: String },
    /// `canvas:link-restore`: the same Link back, id and all, so an Always allow grant on it holds again.
    RestoreLink { link: CanvasLink },
    /// `linked:grant`: Always allow Delegations from this Chat over the Link.
    GrantDelegations { chat: String, link: String },
    /// "Link and ask": a plain user message to the Chat (`body` shown, `prompt` sent).
    AskChat { chat: String, body: String, prompt: String },
    /// `chat:git-note`: what the commit dialog ran, as a note in the Chat (`context: { kind: "git-action" }`).
    GitNote { chat: String, body: String },
    /// `scope:retry-save`: Retry saving a Project whose changes haven't reached disk, by scope key.
    RetrySave { scope: String },
}

impl HostWrite {
    /// The daemon method the write goes out as; a write this device keeps names its storage key.
    pub fn method(&self) -> &'static str {
        match self {
            HostWrite::PatchChat { .. } => "chat:patch",
            HostWrite::ReloadChat { .. } => "chat:reload",
            HostWrite::ForkChat { .. } => "chat:fork",
            HostWrite::ArchiveChat { .. } => "chat:delete",
            HostWrite::UnarchiveChat { .. } => "chat:undo-delete",
            HostWrite::Pin { .. } => "milagre.chatPins",
            HostWrite::SetProjectHidden { .. } => "project:set-hidden",
            HostWrite::SetComputerHidden { .. } => "milagre.hiddenComputers",
            HostWrite::SetRowField { .. } => "milagre.chatRowShow",
            HostWrite::SetFamilyOpen { .. } => "milagre.subchatsOpen",
            HostWrite::AddProject => "project:add",
            HostWrite::NewChat | HostWrite::NewChatIn { .. } => "chat:new",
            HostWrite::AddComputer => "computers:add",
            HostWrite::RemoveProject { .. } => "project:forget",
            HostWrite::AddLink { .. } => "canvas:link-add",
            HostWrite::RemoveLink { .. } => "canvas:link-remove",
            HostWrite::RestoreLink { .. } => "canvas:link-restore",
            HostWrite::GrantDelegations { .. } => "linked:grant",
            HostWrite::AskChat { .. } => "chat:send",
            HostWrite::GitNote { .. } => "chat:git-note",
            HostWrite::RetrySave { .. } => "scope:retry-save",
        }
    }
}

/// A step of the "Commit and open PR" dialog in a folder; its answer comes back as a [`RepoReply`].
#[derive(Clone, Debug, PartialEq)]
pub enum RepoWrite {
    /// `git:commit [{ cwd, message }]`.
    Commit { message: String },
    /// `git:push [{ cwd }]`.
    Push,
    /// `git:open-pr [{ cwd, title, body }]`.
    OpenPr { title: String, body: String },
}

impl RepoWrite {
    pub fn method(&self) -> &'static str {
        match self {
            RepoWrite::Commit { .. } => "git:commit",
            RepoWrite::Push => "git:push",
            RepoWrite::OpenPr { .. } => "git:open-pr",
        }
    }
}

/// What a [`RepoWrite`] answered: the step's result, a refusal included.
#[derive(Clone, Debug, PartialEq)]
pub enum RepoReply {
    Commit(CommitResult),
    Push(PushResult),
    OpenPr(OpenPrResult),
}

impl RepoReply {
    pub fn commit(self) -> Option<CommitResult> {
        if let RepoReply::Commit(result) = self { Some(result) } else { None }
    }

    pub fn push(self) -> Option<PushResult> {
        if let RepoReply::Push(result) = self { Some(result) } else { None }
    }

    pub fn open_pr(self) -> Option<OpenPrResult> {
        if let RepoReply::OpenPr(result) = self { Some(result) } else { None }
    }
}

/// One write. The reply carries what a Chat column action or a dialog step answers, and is empty for the others.
#[derive(Clone, Debug, PartialEq)]
pub enum Write {
    Composer(Action),
    Host(HostWrite),
    Chat(ChatAction),
    /// A write to the PR `number` of the repository at `cwd`; the error says why GitHub refused it.
    Pr {
        cwd: Arc<str>,
        number: u32,
        write: PrWrite,
    },
    /// A step of the commit dialog in the folder `cwd`.
    Repo {
        cwd: Arc<str>,
        write: RepoWrite,
    },
}

impl Write {
    /// The daemon method the write goes out as.
    pub fn method(&self) -> &'static str {
        match self {
            Write::Composer(action) => action.method(),
            Write::Host(write) => write.method(),
            Write::Chat(action) => action.method(),
            Write::Pr { write, .. } => write.method(),
            Write::Repo { write, .. } => write.method(),
        }
    }
}

impl From<Action> for Write {
    fn from(action: Action) -> Self {
        Write::Composer(action)
    }
}

impl From<HostWrite> for Write {
    fn from(write: HostWrite) -> Self {
        Write::Host(write)
    }
}

impl From<ChatAction> for Write {
    fn from(action: ChatAction) -> Self {
        Write::Chat(action)
    }
}
