//! Which tab set a Chat belongs to, read from the sidebar's data (`useWorkspaceTabSources`): its Worktree's, shared by
//! every Chat in it, or the Chat's own in the Project folder.

use super::set::{Member, workspace_key};
use crate::data::{Chat, ChatId, ChatRuns, OpenLink};
use crate::workspace::sidebar::list::{ScopeData, SidebarData};

/// One tab set's place: its key, the scope its Chats' keys start with, and its Chats.
#[derive(Clone, Debug, PartialEq)]
pub struct Workspace {
    pub key: String,
    pub scope: String,
    pub members: Vec<Member>,
    /// The members a list shows: not archived and not an empty starter.
    pub listed: Vec<ChatId>,
    /// The members with a turn running.
    pub running: Vec<ChatId>,
}

impl Workspace {
    pub fn chat_key(&self, chat: ChatId) -> String {
        format!("{}#{chat}", self.scope)
    }

    pub fn chat_of(&self, key: &str) -> Option<ChatId> {
        let (scope, id) = key.rsplit_once('#')?;
        (scope == self.scope).then(|| id.parse().ok()).flatten().filter(|id| self.has(*id))
    }

    pub fn has(&self, chat: ChatId) -> bool {
        self.members.iter().any(|member| member.id == chat)
    }

    pub fn is_listed(&self, chat: ChatId) -> bool {
        self.listed.contains(&chat)
    }

    pub fn parent_of(&self, chat: ChatId) -> Option<ChatId> {
        self.members.iter().find(|member| member.id == chat).and_then(|member| member.parent)
    }
}

/// The tab set the Chat `key` belongs to, when the sidebar knows the Chat.
pub fn of_chat(data: &SidebarData, key: &str) -> Option<Workspace> {
    let (at, id) = data.locate(key)?;
    let scope_data = &data.scopes[at];
    let state = &scope_data.state;
    let chat = state.sessions.get(&id)?;
    let worktree = worktree_id(scope_data, chat);
    let scope = scope_data.project.scope();
    let chats: Vec<_> = match worktree {
        Some(worktree) => state.sessions.values().filter(|other| other.worktree_id == worktree).collect(),
        None => vec![chat],
    };
    Some(from_chats(workspace_key(scope.as_str(), worktree, id), scope.as_str(), &chats, &data.runs))
}

pub fn worktree_id(scope: &ScopeData, chat: &Chat) -> Option<u64> {
    scope.state.worktree_of(chat).filter(|worktree| worktree.path != scope.project.path).map(|worktree| worktree.id)
}

pub fn of_link(link: &OpenLink, runs: &ChatRuns) -> Workspace {
    let scope = link.link.scope();
    let chats: Vec<_> = link.state.sessions.values().collect();
    from_chats(format!("{}#wt:link", scope.as_str()), scope.as_str(), &chats, runs)
}

fn from_chats(key: String, scope: &str, chats: &[&Chat], runs: &ChatRuns) -> Workspace {
    let chat_key = |id| format!("{scope}#{id}");
    let members = chats
        .iter()
        .map(|chat| Member { id: chat.id, parent: chat.parent, archived: chat.archived, done: chat.done_at.is_some() })
        .collect();
    let listed = chats
        .iter()
        .filter(|chat| {
            let run = runs.get(&chat_key(chat.id));
            !chat.archived && chat.is_listed(run.is_some_and(|run| run.waiting() || run.asking()))
        })
        .map(|chat| chat.id)
        .collect();
    let running = chats.iter().filter(|chat| runs.get(&chat_key(chat.id)).is_some()).map(|chat| chat.id).collect();
    Workspace { key, scope: scope.to_owned(), members, listed, running }
}
