//! The sets following the window (`useWorkspaceTabSources`): Chats gone from the list lose their tabs, Chats with no
//! other way in get one, the open Chat's tab comes forward, and each Chat's Browser pages are tabs. Then the panels
//! follow the tab in front (`workspace-stage.ts`): a page tab shows its page over the Chat or beside it, the Changes
//! and pull request tabs open the Changes card.

use rune::Tx;

use super::set::{self, OpenTab, Tab, TabSet};
use super::workspace::{self, Workspace};
use crate::app::State;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::changes;

/// Whether the window shows a Chat the strip can belong to.
pub fn enabled(s: &State) -> bool {
    (s.open.is_some() || s.link.open.is_some()) && !s.canvas.open && !crate::workspace::page_shown(s) && !s.designs_page_open()
}

/// The New Chat tray is open: the strip ends in its draft tab.
pub fn drafting(s: &State) -> bool {
    if let Some(link) = &s.link.open { link.session.is_none() } else { s.composer.new_chat.is_some() }
}

/// Whether the strip draws in place of the Chat's title.
pub fn strip_shown(s: &State) -> bool {
    enabled(s)
        && s.tabs.current.is_some()
        && !(s.link.open.is_some() && s.review.diff.open && changes::shown(s))
        && set::tab_strip_shown(s.tabs.shown().unwrap_or(&TabSet::default()), drafting(s))
}

/// The tab in front of the shown set, unless the draft is.
pub fn front(s: &State) -> Option<OpenTab> {
    if !enabled(s) || drafting(s) {
        return None;
    }
    s.tabs.shown().and_then(TabSet::front).cloned()
}

/// Brings the sets and the panels up to date and writes the sets when due; true when the window changed.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let changed = update(s, clock);
    if s.tabs.due(clock) {
        s.tabs.save_due(clock);
    } else if s.tabs.pending_save() {
        tx.wake_after(std::time::Duration::from_secs_f64(super::SAVE_DELAY));
    }
    changed
}

/// Brings the shown set up to date with the window, then the panels with its tab in front.
pub fn update(s: &mut State, clock: f64) -> bool {
    if !enabled(s) {
        let mut changed = unstage_browser(s);
        let previous = s.tabs.staged.clone();
        if previous.as_deref().is_some_and(|id| id.starts_with("designs:")) {
            super::stage::follow(s, previous.as_deref(), None);
        }
        if s.tabs.current.is_some() || s.tabs.staged.is_some() {
            s.tabs.current = None;
            s.tabs.staged = None;
            s.tabs.followed = None;
            changed = true;
        }
        return changed;
    }
    let mut changed = false;
    let open = (*s.open).clone().unwrap_or_default();
    let found = if let Some(link) = &s.link.open {
        Some(workspace::of_link(&link.opened, &s.sidebar.data.runs))
    } else {
        workspace::of_chat(&s.sidebar.data, &open)
    };
    let workspace_changed = s.tabs.current.as_ref().map(|ws| &ws.key) != found.as_ref().map(|ws| &ws.key);
    if s.tabs.current != found {
        s.tabs.current = found.clone();
        changed = true;
    }
    let Some(ws) = found else { return changed };
    if drafting(s) {
        return follow(s, &ws, workspace_changed) | changed;
    }
    let before = s.tabs.set(&ws.key);
    let mut next = before.clone();
    reconcile(s, &ws, &open, &mut next);
    if next != before {
        let at = s.sidebar_clock() as f64;
        let forwarded = before.front().is_some_and(|front| matches!(front.tab, Tab::Browser { .. }) && next.get(&front.id()).is_none())
            && next.active != before.active;
        s.tabs.put(&ws.key, next, at, clock);
        changed = true;
        if forwarded {
            s.tabs_show_front(&ws);
            return update(s, clock) | changed;
        }
    }
    if !s.tabs.is_settled(&ws.key) {
        s.tabs.settle(&ws.key);
    }
    if s.tabs.followed.as_deref() != Some(open.as_str()) {
        s.tabs.followed = Some(open);
        changed = true;
    }
    follow(s, &ws, workspace_changed) | changed
}

/// The set as the window now has it: listed Chats only, a tab for each lone Chat and the open one, a tab per page.
pub fn reconcile(s: &State, ws: &Workspace, open: &str, set: &mut TabSet) {
    let open_chat = ws.chat_of(open);
    let done = |id| ws.members.iter().any(|member| member.id == id && member.done);
    set.keep_listed(|id| Some(id) == open_chat || (ws.is_listed(id) && !done(id)));
    set.with_lone_chats(&ws.members, |id| ws.is_listed(id));
    if let Some(chat) = open_chat {
        let tab = Tab::Chat { chat };
        let switched = s.tabs.followed.as_deref() != Some(open);
        let owned = set.front().is_some_and(|front| front.tab.is_page() && front.tab.chat() == Some(chat));
        let missing = set.get(&tab.id()).is_none();
        if missing || (switched && !owned) {
            let anchor = ws.parent_of(chat).and_then(|parent| set.subchat_anchor(parent, |id| ws.parent_of(id)));
            set.open(tab, (switched && !owned) || set.tabs.is_empty(), anchor.as_deref(), Some(false));
        }
    }
    pages(s, ws, open_chat, set);
}

/// Every listed Chat's Browser pages as tabs: quiet before the set settles, in front when the open Chat's panel
/// just opened one itself, unread when an agent did.
fn pages(s: &State, ws: &Workspace, open_chat: Option<u64>, set: &mut TabSet) {
    let settled = s.tabs.is_settled(&ws.key);
    let docked = s.dock.is_open(PanelKind::Browser);
    for member in ws.members.iter().filter(|member| ws.is_listed(member.id)) {
        let chat = member.id;
        let browser = s.browser.tabs.chat(&ws.chat_key(chat));
        let gone: Vec<String> = set
            .tabs
            .iter()
            .filter(|open| matches!(&open.tab, Tab::Browser { chat: owner, page } if *owner == chat && !browser.tabs.iter().any(|tab| tab.id == *page)))
            .map(OpenTab::id)
            .collect();
        for id in gone {
            set.close(&id);
        }
        for page in &browser.tabs {
            let tab = Tab::Browser { chat, page: page.id.clone() };
            if set.get(&tab.id()).is_some() {
                continue;
            }
            let picked = Some(chat) == open_chat
                && docked
                && browser.active.as_deref() == Some(page.id.as_str())
                && !s.browser.tabs.opened_by_agent(&page.id);
            match (settled, picked) {
                (false, _) => set.open(tab, false, None, Some(false)),
                (true, true) => set.open(tab, true, None, None),
                (true, false) => set.open(tab, false, None, None),
            }
        }
    }
}

/// The panels follow the tab in front: what the last front tab opened closes, what this one shows opens.
fn follow(s: &mut State, ws: &Workspace, workspace_changed: bool) -> bool {
    let front = front(s);
    let front_id = front.as_ref().map(OpenTab::id);
    if s.tabs.staged == front_id && !workspace_changed {
        return refollow(s, ws, front.as_ref());
    }
    let previous = std::mem::replace(&mut s.tabs.staged, front_id);
    let was = previous.as_deref().unwrap_or_default();
    super::stage::follow(s, previous.as_deref(), front.as_ref());
    let tab = front.map(|open| (open.tab, open.beside));
    let browser = matches!(tab, Some((Tab::Browser { .. }, _)));
    let review = matches!(tab, Some((Tab::Diff | Tab::Pr { .. }, _)));
    if !browser && (was.starts_with("browser:") || s.dock.is_open(PanelKind::Browser)) {
        s.close_browser();
        unstage_browser(s);
    }
    if (was == "diff" || was.starts_with("pr:")) && !review {
        s.dock.close(PanelKind::Changes);
    }
    match tab {
        Some((Tab::Browser { chat, page }, beside)) => {
            let key = ws.chat_key(chat);
            s.open_browser();
            s.browser.tabs.select(&key, &page);
            s.browser.staged = Some(page);
            s.browser.expanded = !beside;
        }
        Some((Tab::Diff, _)) => {
            changes::show(s);
            changes::choose_tab(s, None);
        }
        Some((Tab::Pr { number }, _)) => {
            changes::show(s);
            changes::choose_tab(s, u32::try_from(number).ok());
        }
        _ => {}
    }
    true
}

/// With the front tab already followed: the Browser card closed under a page tab goes back to its Chat, and one
/// opened under any other tab closes, since only a page tab shows it while the strip does.
fn refollow(s: &mut State, ws: &Workspace, front: Option<&OpenTab>) -> bool {
    let docked = s.dock.is_open(PanelKind::Browser);
    let tab = front.map(|open| &open.tab);
    if docked && strip_shown(s) && !matches!(tab, Some(Tab::Browser { .. })) {
        s.close_browser();
        return true;
    }
    let target = match tab {
        Some(Tab::Browser { chat, .. }) if !docked => Tab::Chat { chat: *chat },
        Some(Tab::Browser { .. }) => return false,
        Some(Tab::Terminal { terminal: id, .. })
            if s.terminals.sessions.contains_key(id.as_str())
                && s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.as_deref()) != Some(id.as_str()) =>
        {
            crate::workspace::panel::terminal::stage(s, id);
            return true;
        }
        Some(Tab::Designs { .. }) if s.dock.is_open(PanelKind::Artifacts) => {
            let expanded = !front.expect("design tab").beside;
            if s.designs.expanded == expanded {
                return false;
            }
            s.designs.expanded = expanded;
            return true;
        }
        _ => return false,
    };
    let mut set = s.tabs.set(&ws.key);
    if set.get(&target.id()).is_none() {
        return false;
    }
    set.select(&target.id());
    let at = s.sidebar_clock() as f64;
    let clock = s.timers.now();
    s.tabs.put(&ws.key, set, at, clock);
    if let Tab::Chat { chat } = target {
        s.tabs.staged = Some(target.id());
        unstage_browser(s);
        let key = ws.chat_key(chat);
        if s.open.as_deref() != Some(key.as_str()) {
            s.tabs_open_chat(ws, chat);
        }
    }
    true
}

fn unstage_browser(s: &mut State) -> bool {
    if s.browser.staged.is_none() {
        return false;
    }
    s.browser.staged = None;
    s.browser.expanded = false;
    true
}
