//! The Link workspace (WP-48, `components/LinkWorkspace.tsx`): a named Link's Chats in the Chat card, with the
//! Link's name where a Project's stands, a corner of Changes and Canvas, Changes that list each member Project's
//! Worktree, the canvas narrowed to the Link's Projects, and a palette of the Link's own commands.
//!
//! - `changes.rs`: the member-aware Changes panel (`LinkChangesPanel`).
//!
//! It opens from a Link's shared conversation on a canvas card ([`crate::canvas`]), and closes when a Project's
//! Chat opens.

pub mod changes;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashSet};

use rune::Tx;

use crate::app::State;
use crate::data::review::DiffQuery;
use crate::data::{ChatId, OpenLink, WorktreeBinding};
use crate::logic::diff::git::DiffFilesResult;
use crate::palette::commands::{Action, Glyph, Item};
use crate::platform::commands::Command;
use crate::workspace::ShellModel;
use crate::workspace::panel::changes::load::Read;

/// A member Project's two lists: "Not committed" and "On this branch".
#[derive(Default)]
pub struct MemberLists {
    pub uncommitted: Read<DiffFilesResult>,
    pub committed: Read<DiffFilesResult>,
}

/// An open Link.
pub struct LinkWorkspace {
    pub opened: OpenLink,
    /// The Chat shown; `None` before the Link has one.
    pub session: Option<ChatId>,
    /// The member Project whose Worktree the diff and the PR read (`memberId`); its first when `None`.
    pub member: Option<String>,
    /// Each member's lists, by Project id.
    pub lists: BTreeMap<String, MemberLists>,
    /// Member Projects folded in the Changes panel.
    pub collapsed: HashSet<String>,
}

impl LinkWorkspace {
    /// The shown Chat's member Worktrees.
    pub fn members(&self) -> &[WorktreeBinding] {
        self.session.map_or(&[], |id| self.opened.members_of(id))
    }

    /// The member the diff reads: the chosen one, else the first.
    pub fn chosen(&self) -> Option<&WorktreeBinding> {
        let members = self.members();
        self.member.as_deref().and_then(|id| members.iter().find(|member| member.project_id == id)).or_else(|| members.first())
    }

    pub fn chat_key(&self) -> Option<String> {
        self.session.map(|id| self.opened.link.scope().chat_key(id))
    }
}

/// The Link workspace's state: the open Link, and a Link being read before it opens.
#[derive(Default)]
pub struct Links {
    pub open: Option<LinkWorkspace>,
    read: Read<OpenLink>,
    pending: Option<Option<ChatId>>,
    /// The open Link read again after a `link:state` push.
    refresh: Read<OpenLink>,
    pushes: u64,
    /// The Link being read opens on a new Chat.
    pub fresh: bool,
    /// The Chat the card showed before the Link took it: the loaded Project, which Angelo keeps when it opens from
    /// the Link.
    behind: Option<String>,
}

impl State {
    /// Opens the Link `id` at its Chat `session` (its latest when `None`), once `link:open` answers.
    pub fn open_link_workspace(&mut self, id: &str, session: Option<ChatId>) {
        let read = self.source.open_link(id.to_owned());
        if self.link.open.is_none() && self.link.pending.is_none() {
            self.link.behind = (*self.open).clone();
        }
        self.link.pending = Some(session);
        self.link.read.start(read);
        self.link_landed();
    }

    fn link_landed(&mut self) {
        let Some(session) = self.link.pending else { return };
        if self.link.read.loading() {
            return;
        }
        self.link.pending = None;
        if let Some(error) = self.link.read.error() {
            self.canvas.error = Some(error.to_owned());
            return;
        }
        let Some(opened) = self.link.read.ok().cloned() else { return };
        self.routines.open = false;
        let fresh = std::mem::take(&mut self.link.fresh);
        let session = session.filter(|id| opened.state.chat(*id).is_some()).or_else(|| latest(&opened)).filter(|_| !fresh);
        let model = ShellModel::load_link(self.source.as_ref(), &opened, session);
        self.link.open = Some(LinkWorkspace { opened, session, member: None, lists: BTreeMap::new(), collapsed: HashSet::new() });
        self.link_show(model);
    }

    fn link_show(&mut self, model: anyhow::Result<ShellModel>) {
        if let Ok(model) = model {
            *self.open = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
            self.model.set(model);
            self.reload_composer();
            if self.link.open.as_ref().is_some_and(|link| link.session.is_none()) {
                self.composer_open_link_new_chat();
            }
        }
        self.link_read_members();
    }

    /// Shows another of the open Link's Chats (`pick`); the canvas closes.
    pub fn link_pick(&mut self, session: Option<ChatId>) {
        let Some(link) = &mut self.link.open else { return };
        link.session = session;
        link.member = None;
        link.lists.clear();
        let opened = link.opened.clone();
        self.close_canvas();
        let model = ShellModel::load_link(self.source.as_ref(), &opened, session);
        self.link_show(model);
    }

    /// Leaves the Link workspace, as opening a Project's Chat does.
    pub fn leave_link(&mut self) {
        self.link.open = None;
        self.link.pending = None;
        self.link.behind = None;
        self.canvas.focus = None;
    }

    /// Angelo from the Link (`openOrchestratorFromLink`): the Link closes on the Project loaded behind it, else on the
    /// newest Project the sidebar shows; with neither, the Link stays. Answers whether Angelo may open.
    pub fn leave_link_for_angelo(&mut self) -> bool {
        if let Some(loaded) = self.link.behind.clone() {
            self.show_chat(&loaded);
            return true;
        }
        let Some(scope) = self.next_recent_project() else { return false };
        let prefix = format!("{scope}#");
        match self.sidebar.lists.entries.iter().filter_map(|entry| entry.row()).find(|row| row.key.starts_with(&prefix)) {
            Some(row) => {
                let key = row.key.clone();
                self.show_chat(&key);
            }
            None => self.leave_link(),
        }
        true
    }

    /// The newest Project on this computer the sidebar shows (`nextRecentProject`), by scope.
    fn next_recent_project(&self) -> Option<String> {
        self.sidebar
            .data
            .scopes
            .iter()
            .map(|scope| &scope.project)
            .find(|project| {
                &*project.computer == crate::data::LOCAL && !project.hidden && project.kind == crate::data::ProjectKind::Project
            })
            .map(|project| project.scope().0.to_string())
    }

    /// A member's file in the Changes panel, or a member chosen for the diff: the Review reads its Worktree.
    pub fn link_choose_member(&mut self, project: &str) {
        let Some(link) = &mut self.link.open else { return };
        link.member = Some(project.to_owned());
        self.link_retarget();
    }

    /// Points the Review at the chosen member's Worktree.
    pub fn link_retarget(&mut self) {
        let Some(link) = &self.link.open else { return };
        let (Some(key), Some(member)) = (link.chat_key(), link.chosen().cloned()) else { return };
        let name = link.opened.project(&member.project_id).map(|project| project.name.to_string()).unwrap_or_default();
        let source = self.source.clone();
        self.review.retarget_worktree(source.as_ref(), &key, &name, member.worktree_path.clone(), Some(member.base.to_string()));
    }

    /// Reads each member's lists again.
    pub fn link_read_members(&mut self) {
        let source = self.source.clone();
        let Some(link) = &mut self.link.open else { return };
        let members = link.members().to_vec();
        link.lists.clear();
        for member in members {
            let mut lists = MemberLists::default();
            let base = Some(member.base.to_string());
            lists
                .uncommitted
                .start(source.diff_files(member.worktree_path.clone(), DiffQuery { base: base.clone(), ..DiffQuery::uncommitted() }));
            lists.committed.start(source.diff_files(member.worktree_path.clone(), DiffQuery::committed(base)));
            link.lists.insert(member.project_id.clone(), lists);
        }
    }

    pub fn link_toggle_member(&mut self, project: &str) {
        let Some(link) = &mut self.link.open else { return };
        if !link.collapsed.remove(project) {
            link.collapsed.insert(project.to_owned());
        }
    }

    /// Whether the open Chat is the open Link's.
    pub fn link_shown(&self) -> bool {
        self.link.open.as_ref().is_some_and(|link| link.chat_key().is_some_and(|key| self.open.as_deref() == Some(key.as_str())))
    }
}

/// The Link's Chats the list shows, the latest first.
pub fn listed(opened: &OpenLink) -> Vec<&crate::data::Chat> {
    let mut chats: Vec<_> =
        opened.state.sessions.values().filter(|chat| !chat.archived && chat.parent.is_none() && !chat.is_done()).collect();
    chats.sort_by_key(|chat| std::cmp::Reverse(chat.summary.as_ref().and_then(|summary| summary.last_at).unwrap_or(0)));
    chats
}

fn latest(opened: &OpenLink) -> Option<ChatId> {
    listed(opened).first().map(|chat| chat.id)
}

/// `AppSpec::poll`: `link:open` and the members' lists that answered.
/// `link:state`: the open Link is read again, its Chat shown as it now stands.
fn follow(s: &mut State) -> bool {
    let pushes = s.source.topic("link:state");
    let mut answered = false;
    if pushes != s.link.pushes {
        s.link.pushes = pushes;
        if let Some(id) = s.link.open.as_ref().map(|link| link.opened.link.id.clone()) {
            let read = s.source.open_link(id);
            let wake = s.read_waker();
            s.link.refresh.start_waking(read, wake);
            answered = !s.link.refresh.loading();
        }
    }
    if !(s.link.refresh.land() || answered) {
        return false;
    }
    let Some(opened) = s.link.refresh.ok().cloned() else { return false };
    let Some(link) = s.link.open.as_mut().filter(|link| link.opened.link.id == opened.link.id) else { return false };
    link.opened = opened;
    if let Ok(model) = ShellModel::load_link(s.source.as_ref(), &link.opened, link.session) {
        s.model.set(model);
        s.composer_follow();
    }
    true
}

pub fn poll(s: &mut State, _tx: &mut Tx) -> bool {
    let mut changed = s.link.read.land();
    if changed {
        s.link_landed();
    }
    changed |= follow(s);
    if let Some(link) = &mut s.link.open {
        for lists in link.lists.values_mut() {
            changed |= lists.uncommitted.land();
            changed |= lists.committed.land();
        }
    }
    changed
}

/// The palette's rows in the Link workspace: New Chat, Link Projects…, Edit Link…, Angelo while it is on, the Link's
/// Chats and its Projects (`linkCommands`).
pub fn palette_items(s: &State) -> Option<Vec<Item>> {
    let link = s.link.open.as_ref().filter(|_| s.link_shown() || s.canvas.open)?;
    let mut items = vec![
        Item::new("link/new", "New Chat", "Actions", Glyph::Chat, Action::LinkPick(None)),
        Item::new("link/link", "Link Projects\u{2026}", "Actions", Glyph::Link, Action::Unported("link.add")),
        Item::new("link/edit-link", "Edit Link\u{2026}", "Actions", Glyph::Link, Action::Unported("link.edit")),
    ];
    if s.angelo_enabled() {
        items.push(Item::new("link/orchestrator", "Angelo", "Actions", Glyph::Orchestrator, Action::Command(Command::OpenOrchestrator)));
    }
    items.extend(listed(&link.opened).into_iter().map(|chat| {
        Item::new(format!("link/chat/{}", chat.id), chat.display_title(&[]), "Chats", Glyph::Chat, Action::LinkPick(Some(chat.id)))
    }));
    items.extend(link.opened.projects.iter().map(|project| {
        Item::new(
            format!("link/project/{}", project.id),
            project.name.to_string(),
            "Projects",
            Glyph::Folder,
            Action::SwitchProject(project.path.to_string()),
        )
    }));
    Some(items)
}
