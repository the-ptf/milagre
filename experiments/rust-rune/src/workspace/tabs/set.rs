//! A Worktree's tab set, ported from main's `packages/shared/src/workspace-tabs.ts`: which tabs are open, in what
//! order, which one is in front, and the rules for opening, closing and moving them.

use serde_json::{Map, Value, json};

use crate::data::ChatId;

/// What a tab shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Tab {
    New { id: String },
    Chat { chat: ChatId },
    Browser { chat: ChatId, page: String },
    Designs { chat: ChatId, page: String },
    Terminal { chat: ChatId, terminal: String },
    Diff,
    Pr { number: u64 },
}

/// A tab in the strip: what it shows, whether something new landed in it while it was behind, and whether a page tab
/// shows beside its Chat.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenTab {
    pub tab: Tab,
    pub unread: bool,
    pub beside: bool,
}

impl OpenTab {
    pub fn id(&self) -> String {
        self.tab.id()
    }
}

/// One Worktree's tabs and the one in front.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TabSet {
    pub tabs: Vec<OpenTab>,
    pub active: Option<String>,
}

/// A Chat's family as the set's rules read it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Member {
    pub id: ChatId,
    pub parent: Option<ChatId>,
    pub archived: bool,
    pub done: bool,
}

/// What closing a Chat's tab does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseAction {
    ConfirmMain,
    Close,
    Done,
    ConfirmDone,
}

impl Tab {
    pub fn id(&self) -> String {
        match self {
            Tab::New { id } => format!("new:{id}"),
            Tab::Chat { chat } => format!("chat:{chat}"),
            Tab::Browser { chat, page } => format!("browser:{chat}:{page}"),
            Tab::Designs { chat, page } => format!("designs:{chat}:{page}"),
            Tab::Terminal { chat, terminal } => format!("terminal:{chat}:{terminal}"),
            Tab::Diff => "diff".into(),
            Tab::Pr { number } => format!("pr:{number}"),
        }
    }

    /// The Chat a tab belongs to, when it belongs to one.
    pub fn chat(&self) -> Option<ChatId> {
        match self {
            Tab::Chat { chat } | Tab::Browser { chat, .. } | Tab::Designs { chat, .. } | Tab::Terminal { chat, .. } => Some(*chat),
            Tab::New { .. } | Tab::Diff | Tab::Pr { .. } => None,
        }
    }

    /// A page that can show beside its Chat.
    pub fn is_page(&self) -> bool {
        matches!(self, Tab::Browser { .. } | Tab::Designs { .. } | Tab::Terminal { .. })
    }

    fn to_json(&self) -> Value {
        match self {
            Tab::New { id } => json!({"kind": "new", "id": id}),
            Tab::Chat { chat } => json!({"kind": "chat", "chatId": chat}),
            Tab::Browser { chat, page } => json!({"kind": "browser", "chatId": chat, "pageId": page}),
            Tab::Designs { chat, page } => json!({"kind": "designs", "chatId": chat, "page": page}),
            Tab::Terminal { chat, terminal } => json!({"kind": "terminal", "chatId": chat, "terminalId": terminal}),
            Tab::Diff => json!({"kind": "diff"}),
            Tab::Pr { number } => json!({"kind": "pr", "number": number}),
        }
    }

    fn from_json(value: &Value) -> Option<Tab> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        let chat = value.get("chatId").and_then(Value::as_u64);
        Some(match value.get("kind")?.as_str()? {
            "new" => Tab::New { id: text("id")? },
            "chat" => Tab::Chat { chat: chat? },
            "browser" => Tab::Browser { chat: chat?, page: text("pageId")? },
            "designs" => Tab::Designs { chat: chat?, page: text("page")? },
            "terminal" => Tab::Terminal { chat: chat?, terminal: text("terminalId")? },
            "diff" => Tab::Diff,
            "pr" => Tab::Pr { number: value.get("number")?.as_u64()? },
            _ => return None,
        })
    }
}

/// The tab set a Chat belongs to: its Worktree's, or the Chat's own when it sits in the Project folder.
pub fn workspace_key(scope: &str, worktree: Option<u64>, chat: ChatId) -> String {
    match worktree {
        Some(id) => format!("{scope}#wt:{id}"),
        None => format!("{scope}#chat:{chat}"),
    }
}

/// The oldest live Chat that is not a Subchat of another Chat in the set.
pub fn main_chat(members: &[Member]) -> Option<ChatId> {
    let live: Vec<&Member> = members.iter().filter(|member| !member.archived && !member.done).collect();
    live.iter()
        .filter(|member| member.parent.is_none_or(|parent| !live.iter().any(|other| other.id == parent)))
        .map(|member| member.id)
        .min()
}

pub fn close_action(chat: ChatId, members: &[Member], running: bool) -> CloseAction {
    if Some(chat) == main_chat(members) {
        return CloseAction::ConfirmMain;
    }
    let parent = members.iter().find(|member| member.id == chat).and_then(|member| member.parent);
    if parent.is_some_and(|parent| members.iter().any(|member| member.id == parent && !member.archived)) {
        return CloseAction::Close;
    }
    if running { CloseAction::ConfirmDone } else { CloseAction::Done }
}

pub fn tab_strip_shown(set: &TabSet, drafting: bool) -> bool {
    !drafting || !set.tabs.is_empty()
}

impl TabSet {
    pub fn position(&self, id: &str) -> Option<usize> {
        self.tabs.iter().position(|tab| tab.id() == id)
    }

    pub fn get(&self, id: &str) -> Option<&OpenTab> {
        self.tabs.iter().find(|tab| tab.id() == id)
    }

    pub fn front(&self) -> Option<&OpenTab> {
        self.active.as_deref().and_then(|id| self.get(id))
    }

    /// Opens `tab`, or brings it forward when it is open. A tab opened without focus lands unread unless `unread` is
    /// false; `after` places a new tab right after another one.
    pub fn open(&mut self, tab: Tab, focus: bool, after: Option<&str>, unread: Option<bool>) {
        let id = tab.id();
        if self.position(&id).is_some() {
            if focus {
                self.select(&id);
            }
            return;
        }
        let opened = OpenTab { tab, unread: !focus && unread != Some(false), beside: false };
        match after.and_then(|anchor| self.position(anchor)) {
            Some(at) => self.tabs.insert(at + 1, opened),
            None => self.tabs.push(opened),
        }
        if focus || self.active.is_none() {
            self.active = Some(id);
        }
    }

    pub fn select(&mut self, id: &str) {
        let Some(at) = self.position(id) else { return };
        self.tabs[at].unread = false;
        self.active = Some(id.to_owned());
    }

    /// Closes a tab. Closing the one in front brings forward its left neighbour, or the new first tab.
    pub fn close(&mut self, id: &str) {
        let Some(at) = self.position(id) else { return };
        self.tabs.remove(at);
        if self.active.as_deref() != Some(id) {
            return;
        }
        self.active = None;
        if let Some(next) = self.tabs.get(at.saturating_sub(1)).map(OpenTab::id) {
            self.select(&next);
        }
    }

    pub fn set_beside(&mut self, id: &str, beside: bool) {
        if let Some(at) = self.position(id) {
            self.tabs[at].beside = beside;
        }
    }

    /// Closes every tab but `id`, and those `stays` keeps.
    pub fn close_others(&mut self, id: &str, stays: impl Fn(&OpenTab) -> bool) {
        if self.position(id).is_none() {
            return;
        }
        self.tabs.retain(|tab| tab.id() == id || stays(tab));
        self.select(id);
    }

    /// Puts `tab` where tab `id` was and brings it forward.
    pub fn replace(&mut self, id: &str, tab: Tab) {
        let Some(at) = self.position(id) else {
            self.open(tab, true, None, None);
            return;
        };
        self.tabs.remove(at);
        if self.active.as_deref() == Some(id) {
            self.active = None;
        }
        let new_id = tab.id();
        if self.position(&new_id).is_some() {
            self.select(&new_id);
            return;
        }
        self.tabs.insert(at, OpenTab { tab, unread: false, beside: false });
        self.active = Some(new_id);
    }

    /// Moves a tab to `index` among the others; false when nothing moved.
    pub fn move_to(&mut self, id: &str, index: usize) -> bool {
        let Some(from) = self.position(id) else { return false };
        let moved = self.tabs.remove(from);
        let at = index.min(self.tabs.len());
        self.tabs.insert(at, moved);
        at != from
    }

    /// Where a new Subchat's tab goes: after its parent's tab and the Subchat tabs that already follow it.
    pub fn subchat_anchor(&self, parent: ChatId, parent_of: impl Fn(ChatId) -> Option<ChatId>) -> Option<String> {
        let start = self.tabs.iter().position(|tab| tab.tab == Tab::Chat { chat: parent })?;
        let mut end = start;
        while end + 1 < self.tabs.len() && descends(&self.tabs[end + 1].tab, parent, &parent_of) {
            end += 1;
        }
        Some(self.tabs[end].id())
    }

    /// Gives a tab to each live Chat that has no other way in: neither the main Chat nor a Subchat of a Chat in the set.
    pub fn with_lone_chats(&mut self, members: &[Member], listed: impl Fn(ChatId) -> bool) {
        let live: Vec<Member> = members.iter().copied().filter(|member| !member.archived && !member.done).collect();
        let main = main_chat(&live);
        for member in &live {
            let orphan = member.parent.is_none_or(|parent| !live.iter().any(|other| other.id == parent));
            if Some(member.id) != main && listed(member.id) && orphan {
                self.open(Tab::Chat { chat: member.id }, false, None, Some(false));
            }
        }
    }

    /// Drops the tabs of Chats that are gone, with whatever they own.
    pub fn keep_listed(&mut self, listed: impl Fn(ChatId) -> bool) {
        let before = self.tabs.clone();
        self.tabs.retain(|tab| tab.tab.chat().is_none_or(&listed));
        if self.tabs.len() == before.len() {
            return;
        }
        if self.tabs.is_empty() {
            self.active = None;
            return;
        }
        if self.active.as_deref().is_some_and(|id| self.position(id).is_some()) {
            return;
        }
        let at = self.active.as_deref().and_then(|id| before.iter().position(|tab| tab.id() == id)).unwrap_or(0);
        let fallback = before[..at].iter().rev().find(|tab| self.tabs.contains(tab)).unwrap_or(&self.tabs[0]).id();
        self.active = Some(fallback);
    }

    /// ⌘1 to ⌘8 for the first eight, ⌘9 for the last.
    pub fn shortcut_digit(&self, id: &str) -> Option<u8> {
        let at = self.position(id)?;
        let digit = u8::try_from(at + 1).ok();
        if at + 1 == self.tabs.len() {
            return Some(if at < 8 { digit? } else { 9 });
        }
        if at < 8 { digit } else { None }
    }

    pub fn for_digit(&self, digit: u8) -> Option<&OpenTab> {
        match digit {
            9 => self.tabs.last(),
            1..=8 => self.tabs.get(usize::from(digit - 1)),
            _ => None,
        }
    }

    pub fn to_json(&self, at: f64) -> Value {
        let tabs: Vec<Value> = self
            .tabs
            .iter()
            .map(|open| {
                let mut value = open.tab.to_json();
                if open.unread {
                    value["unread"] = Value::Bool(true);
                }
                if open.beside {
                    value["beside"] = Value::Bool(true);
                }
                value
            })
            .collect();
        json!({"tabs": tabs, "active": self.active, "at": at})
    }
}

fn descends(tab: &Tab, ancestor: ChatId, parent_of: &impl Fn(ChatId) -> Option<ChatId>) -> bool {
    let Tab::Chat { chat } = tab else { return false };
    let mut seen = vec![*chat];
    let mut at = parent_of(*chat);
    while let Some(id) = at {
        if id == ancestor {
            return true;
        }
        if seen.contains(&id) {
            return false;
        }
        seen.push(id);
        at = parent_of(id);
    }
    false
}

/// Stored tab sets by workspace key, each with when it was last used.
pub type Stored = Vec<(String, TabSet, f64)>;

/// Reads stored tab sets, dropping anything malformed.
pub fn parse(value: &Value) -> Stored {
    let Some(map) = value.as_object() else { return Vec::new() };
    map.iter()
        .filter_map(|(key, entry)| {
            let tabs: Vec<OpenTab> = entry
                .get("tabs")?
                .as_array()?
                .iter()
                .filter_map(|value| {
                    let flag = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(false);
                    Some(OpenTab { tab: Tab::from_json(value)?, unread: flag("unread"), beside: flag("beside") })
                })
                .collect();
            let active = entry
                .get("active")
                .and_then(Value::as_str)
                .filter(|id| tabs.iter().any(|tab| tab.id() == *id))
                .map(str::to_owned)
                .or_else(|| tabs.first().map(OpenTab::id));
            let at = entry.get("at").and_then(Value::as_f64).filter(|at| at.is_finite()).unwrap_or(0.0);
            Some((key.clone(), TabSet { tabs, active }, at))
        })
        .collect()
}

/// The tab sets a device keeps, most recently used first, at most `limit` of them.
pub fn prune(mut sets: Stored, limit: usize) -> Stored {
    sets.retain(|(_, set, _)| !set.tabs.is_empty());
    sets.sort_by(|a, b| b.2.total_cmp(&a.2));
    sets.truncate(limit);
    sets
}

pub fn to_json(sets: &Stored) -> Value {
    let mut map = Map::new();
    for (key, set, at) in sets {
        map.insert(key.clone(), set.to_json(*at));
    }
    Value::Object(map)
}
