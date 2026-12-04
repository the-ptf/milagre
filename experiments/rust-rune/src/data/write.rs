//! [`HostWrite`]: the writes a view asks the host for, one variant per daemon call (named in its doc), sent through
//! [`super::DataSource::write`]. The sidebar applies each change to its own copy of the data at once (the desktop's
//! optimistic update, held while the host catches up), then sends the write; an undo sends the opposite write.
//!
//! [`super::FixtureSource`] records every write so a test reads what an action sent; the daemon adapter maps each
//! variant to its method.

/// What a Chat patch changes (`chat:patch [scope, id, patch]`).
#[derive(Clone, Debug, PartialEq)]
pub enum ChatPatch {
    /// `title`: the new name; empty puts the generated one back.
    Title(String),
    /// `unread`.
    Unread(bool),
    /// `doneAt`: when it moved to Done, `None` for Reopen.
    DoneAt(Option<i64>),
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

/// `ProjectLink`: a canvas Link between two ends.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanvasLink {
    pub id: String,
    pub a: LinkEnd,
    pub b: LinkEnd,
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
}
