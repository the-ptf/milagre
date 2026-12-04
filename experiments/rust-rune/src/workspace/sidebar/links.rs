//! Canvas Links in the sidebar (S-15, WP-49): `shared/chat-links.mjs` and `components/sidebar/SidebarLinks.tsx`.
//!
//! - The rules, pure: which Links reach a Chat's Worktree, whether two Chats are linked already, the endpoints a new
//!   Link gets, why a Chat can't be picked, how a Link's other end is named, and the message "Link and ask" sends.
//! - The sidebar's side: the Create Link popover a drop or "Link with…" opens, the "Link with…" and "Remove Link
//!   with…" pickers, and the writes (`canvas:link-add`, `linked:grant`, the ask, `canvas:link-remove`,
//!   `canvas:link-restore`), each with an undo step in the toast where React offers one.

use rune::TextEdit;

use crate::app::State;
use crate::data::{CanvasLink, HostWrite, LOCAL, LinkEnd};

/// The space between the sidebar and a popover a drop opens beside it (`aside.right + 8`).
pub const POPOVER_GAP: f32 = 8.0;

/// What a new Link joins (`LinkScope`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LinkScope {
    #[default]
    Worktrees,
    Projects,
}

/// Why a Chat can't be linked to another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkProblem {
    SameWorktree,
    Linked,
}

impl LinkProblem {
    /// `LINK_PROBLEM_LABEL`: the short reason a list shows beside a Chat that can't be picked.
    pub fn label(self) -> &'static str {
        match self {
            LinkProblem::SameWorktree => "Same worktree",
            LinkProblem::Linked => "Already linked",
        }
    }

    /// `DROP_HINTS`: what a drop on a row that can't be linked says.
    pub fn drop_hint(self) -> &'static str {
        match self {
            LinkProblem::SameWorktree => "Same worktree: a Link joins two different Worktrees",
            LinkProblem::Linked => "Already linked",
        }
    }
}

/// `endpointCovers`: one end of a Link stands for this Worktree (the Worktree itself, or its whole Project).
pub fn endpoint_covers(end: &LinkEnd, worktree: &LinkEnd) -> bool {
    end.project_id == worktree.project_id && (end.worktree_path.is_none() || end.worktree_path == worktree.worktree_path)
}

/// `linkBetween`: the Link that already joins the two Worktrees, either way round.
pub fn link_between<'a>(links: &'a [CanvasLink], a: &LinkEnd, b: &LinkEnd) -> Option<&'a CanvasLink> {
    links.iter().find(|link| {
        (endpoint_covers(&link.a, a) && endpoint_covers(&link.b, b)) || (endpoint_covers(&link.a, b) && endpoint_covers(&link.b, a))
    })
}

/// `linkedEnds`: every Link that reaches the Worktree, with its other end, in the Links' order.
pub fn linked_ends<'a>(links: &'a [CanvasLink], worktree: &LinkEnd) -> Vec<(&'a CanvasLink, &'a LinkEnd)> {
    links
        .iter()
        .filter_map(|link| {
            if endpoint_covers(&link.a, worktree) {
                Some((link, &link.b))
            } else if endpoint_covers(&link.b, worktree) {
                Some((link, &link.a))
            } else {
                None
            }
        })
        .collect()
}

/// `canLinkProjects`: a Project↔Project Link only joins two different Projects.
pub fn can_link_projects(a: &str, b: &str) -> bool {
    !a.is_empty() && !b.is_empty() && a != b
}

/// `linkEndpoints`: the two ends of a new Link between two Chats' Worktrees; "projects" falls back to the
/// Worktrees when both are in one Project.
pub fn link_endpoints(a: &LinkEnd, b: &LinkEnd, scope: LinkScope) -> (LinkEnd, LinkEnd) {
    if scope == LinkScope::Projects && can_link_projects(&a.project_id, &b.project_id) {
        return (LinkEnd::project(&a.project_id), LinkEnd::project(&b.project_id));
    }
    (a.clone(), b.clone())
}

/// `linkProblem`: both in one Worktree, or a Link already joins them.
pub fn link_problem(links: &[CanvasLink], source: &LinkEnd, target: &LinkEnd) -> Option<LinkProblem> {
    if source == target {
        return Some(LinkProblem::SameWorktree);
    }
    link_between(links, source, target).map(|_| LinkProblem::Linked)
}

/// `linkedEndLabel`: "web / login-form", or "All of web" for a whole Project.
pub fn linked_end_label(end: &LinkEnd, project: Option<&str>, branch: Option<&str>) -> String {
    let name = project.filter(|name| !name.is_empty()).unwrap_or("Unavailable Project");
    let Some(path) = &end.worktree_path else { return format!("All of {name}") };
    let folder = branch.filter(|branch| !branch.is_empty()).map(str::to_owned).unwrap_or_else(|| {
        let trimmed = path.trim_end_matches(['/', '\\']);
        trimmed.rsplit(['/', '\\']).next().filter(|part| !part.is_empty()).unwrap_or(path).to_owned()
    });
    format!("{name} / {folder}")
}

/// `linkAskMessage`: what goes to Chat A as a plain user message (`body`) and what its agent reads (`prompt`).
pub fn link_ask_message(message: &str, target: &LinkChat) -> (String, String) {
    let parts: Vec<&str> =
        [Some(target.project.as_str()), target.branch.as_deref()].into_iter().flatten().filter(|p| !p.is_empty()).collect();
    let place = if parts.is_empty() { String::new() } else { format!(" ({})", parts.join(" / ")) };
    let body = format!("{}\n\nDestination: “{}”{place}, in a linked Worktree.", message.trim(), target.label);
    let worktree = target.end.as_ref().and_then(|end| end.worktree_path.clone()).unwrap_or_default();
    let prompt = format!(
        "{body}\n\nThat Chat is {} in the linked Worktree {worktree}. If this needs changes there, make a Delegation to it with your \
         Link tools (a Negotiation if the two sides must agree first); otherwise answer here.",
        target.key
    );
    (body, prompt)
}

/// A Chat as the Link popovers name it.
#[derive(Clone, Debug, PartialEq)]
pub struct LinkChat {
    pub key: String,
    pub label: String,
    pub branch: Option<String>,
    pub project: String,
    pub end: Option<LinkEnd>,
}

impl LinkChat {
    /// `sideName`.
    pub fn side_name(&self) -> &str {
        self.branch.as_deref().unwrap_or(&self.label)
    }
}

/// Which picker is open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PickMode {
    Link,
    Remove,
}

/// A picker line: a Chat to link with, or a Link to remove.
#[derive(Clone, Debug, PartialEq)]
pub struct PickEntry {
    pub key: String,
    pub title: String,
    pub detail: Option<String>,
    pub problem: Option<LinkProblem>,
}

/// Where a popover opens: beside the sidebar at a dropped row's top, or where a row's menu was opened.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Anchor {
    pub left: f32,
    pub top: f32,
}

impl Anchor {
    /// Beside the sidebar card, whose right edge is at `edge`, at `top` (`anchorAt`).
    pub fn beside(edge: f32, top: f32) -> Self {
        Anchor { left: edge + POPOVER_GAP, top: top.max(POPOVER_GAP) }
    }
}

/// The Create Link popover or a picker, open at its anchor.
pub enum LinkOverlay {
    Ask { source: LinkChat, target: Box<LinkChat>, projects: bool, scope: LinkScope, allow: bool, ask: Box<TextEdit>, at: Anchor },
    Pick { mode: PickMode, source: LinkChat, entries: Vec<PickEntry>, query: Box<TextEdit>, active: usize, at: Anchor },
}

/// The picker's lines a search keeps: every word in the title or detail, any case.
pub fn shown_entries<'a>(entries: &'a [PickEntry], query: &str) -> Vec<&'a PickEntry> {
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    entries
        .iter()
        .filter(|entry| {
            let hay = format!("{} {}", entry.title, entry.detail.as_deref().unwrap_or_default()).to_lowercase();
            words.iter().all(|word| hay.contains(word))
        })
        .collect()
}

/// The line the arrows highlight, among the shown lines that can be picked.
pub fn active_entry<'a>(entries: &'a [PickEntry], query: &str, active: usize) -> Option<&'a PickEntry> {
    let pickable: Vec<&PickEntry> = shown_entries(entries, query).into_iter().filter(|entry| entry.problem.is_none()).collect();
    pickable.get(active.min(pickable.len().saturating_sub(1))).copied()
}

impl State {
    /// Whether the Chats of scope `scope` take part in Links (`linkProjectIdOf`): a Project of this computer with Git.
    pub fn sidebar_scope_linkable(&self, scope: usize) -> bool {
        self.sidebar.data.scopes.get(scope).is_some_and(|scope| {
            !scope.project.is_chats_home() && scope.project.git && scope.project.computer.as_ref() == LOCAL && !scope.project.hidden
        })
    }

    /// The Link end of a Chat's Worktree (`worktreeOf`), when its scope can be linked.
    pub fn sidebar_link_end(&self, key: &str) -> Option<LinkEnd> {
        let data = &self.sidebar.data;
        let (scope, id) = data.locate(key)?;
        if !self.sidebar_scope_linkable(scope) {
            return None;
        }
        let chat = data.scopes[scope].state.sessions.get(&id)?;
        let worktree = data.scopes[scope].state.worktree_of(chat)?;
        Some(LinkEnd::worktree(data.scopes[scope].project.scope().as_str(), &worktree.path))
    }

    pub fn sidebar_link_chat(&self, key: &str) -> Option<LinkChat> {
        let data = &self.sidebar.data;
        let (scope, id) = data.locate(key)?;
        let scope_data = &data.scopes[scope];
        let chat = scope_data.state.sessions.get(&id)?;
        Some(LinkChat {
            key: key.to_owned(),
            label: chat.display_title(&[]),
            branch: scope_data.state.worktree_of(chat).map(|worktree| worktree.name.to_string()),
            project: scope_data.project.name.to_string(),
            end: self.sidebar_link_end(key),
        })
    }

    fn sidebar_branch_at(&self, id: &str, path: &str) -> Option<String> {
        let scope = self.sidebar.data.scopes.iter().find(|scope| scope.project.scope().as_str() == id)?;
        scope.state.worktrees.values().find(|w| w.path.as_ref() == path).map(|w| w.name.to_string())
    }

    /// `endsFor`: each Link reaching the Chat's Worktree, by id, named by its other end.
    pub fn sidebar_linked_ends(&self, key: &str) -> Vec<(String, String)> {
        let Some(end) = self.sidebar_link_end(key) else { return Vec::new() };
        linked_ends(&self.sidebar.data.links, &end)
            .into_iter()
            .map(|(link, other)| {
                let project = self
                    .sidebar
                    .data
                    .scopes
                    .iter()
                    .find(|s| s.project.scope().as_str() == other.project_id)
                    .map(|s| s.project.name.to_string());
                let branch = other.worktree_path.as_deref().and_then(|path| self.sidebar_branch_at(&other.project_id, path));
                (link.id.clone(), linked_end_label(other, project.as_deref(), branch.as_deref()))
            })
            .collect()
    }

    /// Opens the Create Link popover beside the sidebar at `top`: `source` asks to be linked with `target`.
    pub fn sidebar_ask_link(&mut self, source: &str, target: &str, top: f32) {
        self.sidebar_ask_link_at(source, target, Anchor::beside(crate::workspace::sidebar_right(self), top));
    }

    pub fn sidebar_ask_link_at(&mut self, source: &str, target: &str, at: Anchor) {
        let (Some(source), Some(target)) = (self.sidebar_link_chat(source), self.sidebar_link_chat(target)) else { return };
        let projects = match (&source.end, &target.end) {
            (Some(a), Some(b)) => can_link_projects(&a.project_id, &b.project_id),
            _ => false,
        };
        self.sidebar.menu = None;
        self.sidebar.links_open = Some(LinkOverlay::Ask {
            source,
            target: Box::new(target),
            projects,
            scope: LinkScope::Worktrees,
            allow: false,
            ask: Box::new(TextEdit::new("")),
            at,
        });
    }

    /// Opens "Link with…" (every other Chat with a Worktree) or "Remove Link with…" (the Chat's Links) beside the
    /// sidebar at `top`.
    pub fn sidebar_pick_link(&mut self, source: &str, mode: PickMode, top: f32) {
        self.sidebar_pick_link_at(source, mode, Anchor::beside(crate::workspace::sidebar_right(self), top));
    }

    pub fn sidebar_pick_link_at(&mut self, source: &str, mode: PickMode, at: Anchor) {
        let Some(chat) = self.sidebar_link_chat(source) else { return };
        let entries = match mode {
            PickMode::Remove => self
                .sidebar_linked_ends(source)
                .into_iter()
                .map(|(id, label)| PickEntry { key: id, title: label, detail: None, problem: None })
                .collect(),
            PickMode::Link => self.sidebar_link_candidates(&chat),
        };
        self.sidebar.menu = None;
        self.sidebar.links_open =
            Some(LinkOverlay::Pick { mode, source: chat, entries, query: Box::new(TextEdit::new("")), active: 0, at });
    }

    /// The search changed: the highlight goes back to the first line.
    pub fn sidebar_link_query_changed(&mut self) {
        if let Some(LinkOverlay::Pick { active, .. }) = &mut self.sidebar.links_open {
            *active = 0;
        }
    }

    /// ↓ or ↑ in "Link with…": the highlight moves through the lines that can be picked, round the ends.
    pub fn sidebar_link_move(&mut self, down: bool) {
        let Some(LinkOverlay::Pick { mode: PickMode::Link, entries, query, active, .. }) = &mut self.sidebar.links_open else { return };
        let count = shown_entries(entries, &query.text).iter().filter(|entry| entry.problem.is_none()).count();
        if count == 0 {
            return;
        }
        let at = (*active).min(count - 1);
        *active = if down { (at + 1) % count } else { (at + count - 1) % count };
    }

    /// Return in the search: the highlighted line.
    pub fn sidebar_link_pick_active(&mut self) {
        let Some(LinkOverlay::Pick { entries, query, active, .. }) = &self.sidebar.links_open else { return };
        if let Some(key) = active_entry(entries, &query.text, *active).map(|entry| entry.key.clone()) {
            self.sidebar_pick(&key);
        }
    }

    /// `linkCandidates`: every other Chat with a Worktree, newest first, each saying why it can't be picked.
    fn sidebar_link_candidates(&self, source: &LinkChat) -> Vec<PickEntry> {
        let Some(a) = &source.end else { return Vec::new() };
        let mut out = Vec::new();
        for (scope_ix, scope) in self.sidebar.data.scopes.iter().enumerate() {
            if !self.sidebar_scope_linkable(scope_ix) {
                continue;
            }
            let key_scope = scope.project.scope();
            for chat in scope.state.sessions.values().rev().filter(|chat| !chat.archived) {
                let key = key_scope.chat_key(chat.id);
                if key == source.key {
                    continue;
                }
                let Some(candidate) = self.sidebar_link_chat(&key) else { continue };
                let Some(b) = &candidate.end else { continue };
                let detail = match &candidate.branch {
                    Some(branch) => format!("{} / {branch}", candidate.project),
                    None => candidate.project.clone(),
                };
                out.push(PickEntry {
                    key,
                    title: candidate.label,
                    detail: Some(detail),
                    problem: link_problem(&self.sidebar.data.links, a, b),
                });
            }
        }
        out
    }

    /// A picker line chosen: remove that Link, or ask to link with that Chat.
    pub fn sidebar_pick(&mut self, key: &str) {
        let Some(LinkOverlay::Pick { mode, source, entries, query, active, at }) = self.sidebar.links_open.take() else { return };
        if entries.iter().any(|entry| entry.key == key && entry.problem.is_some()) {
            self.sidebar.links_open = Some(LinkOverlay::Pick { mode, source, entries, query, active, at });
            return;
        }
        match mode {
            PickMode::Remove => self.sidebar_remove_link(key, true),
            PickMode::Link => self.sidebar_ask_link_at(&source.key, key, at),
        }
    }

    /// `create`: the Link (`canvas:link-add`), then Always allow (`linked:grant`), then the ask; one toast, whose
    /// Undo removes the Link.
    pub fn sidebar_create_link(&mut self) {
        let Some(LinkOverlay::Ask { source, target, scope, allow, ask, .. }) = self.sidebar.links_open.take() else { return };
        let (Some(a), Some(b)) = (&source.end, &target.end) else { return };
        let (first, second) = link_endpoints(a, b, scope);
        self.sidebar_send(HostWrite::AddLink { a: first.clone(), b: second.clone() });
        self.sidebar.next_link += 1;
        let link = CanvasLink { id: format!("link-{}", self.sidebar.next_link), a: first, b: second };
        self.sidebar.data.links.push(link.clone());
        if allow {
            self.sidebar_send(HostWrite::GrantDelegations { chat: source.key.clone(), link: link.id.clone() });
        }
        let message = ask.text.trim();
        let toast = if message.is_empty() {
            "Link created".to_owned()
        } else {
            let (body, prompt) = link_ask_message(message, &target);
            self.sidebar_send(HostWrite::AskChat { chat: source.key.clone(), body, prompt });
            format!("Link created. Asked “{}”.", source.label)
        };
        self.sidebar.book.link_created(&toast, &link.id);
        self.sidebar_after_book();
    }

    /// Removes a Link (`canvas:link-remove`); with `offer_undo`, the toast's Undo puts the same Link back.
    pub fn sidebar_remove_link(&mut self, id: &str, offer_undo: bool) {
        let Some(at) = self.sidebar.data.links.iter().position(|link| link.id == id) else { return };
        let link = self.sidebar.data.links.remove(at);
        self.sidebar_send(HostWrite::RemoveLink { id: id.to_owned() });
        if offer_undo {
            self.sidebar.book.link_removed(&link);
            self.sidebar_after_book();
        }
    }

    /// Puts a removed Link back, id and all (`canvas:link-restore`).
    pub fn sidebar_restore_link(&mut self, link: CanvasLink) {
        if self.sidebar.data.links.iter().any(|known| known.id == link.id) {
            return;
        }
        self.sidebar_send(HostWrite::RestoreLink { link: link.clone() });
        self.sidebar.data.links.push(link);
    }

    pub fn sidebar_close_links(&mut self) {
        self.sidebar.links_open = None;
    }
}
