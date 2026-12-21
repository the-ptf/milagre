//! What the strip's presses do (`WorkspaceTabStrip`): bring a tab forward, close it (asking first for the main
//! Chat or a running one, setting a Chat that lives only as a tab aside in Done), open a New tab, move and pin tabs.

use rune::Tx;

use super::set::{CloseAction, Tab, TabSet, close_action};
use super::sync::drafting;
use super::workspace::Workspace;
use super::{Confirm, Drag};
use crate::app::State;

impl State {
    pub(super) fn tabs_edit(&mut self, change: impl FnOnce(&Workspace, &mut TabSet)) -> Option<Workspace> {
        let ws = self.tabs.current.clone()?;
        let mut set = self.tabs.set(&ws.key);
        change(&ws, &mut set);
        let at = self.sidebar_clock() as f64;
        let clock = self.timers.now();
        self.tabs.put(&ws.key, set, at, clock);
        Some(ws)
    }

    /// Brings tab `id` forward and shows what it holds: its Chat, or the Chat whose page it is.
    pub fn tabs_select(&mut self, id: &str) {
        let Some(ws) = self.tabs_edit(|_, set| set.select(id)) else { return };
        if self.link.open.is_none() && drafting(self) {
            self.composer_close_new_chat();
        }
        self.tabs_show_front(&ws);
    }

    /// The Browser toggle while tabs show: a blank page in the open Chat, as a tab in front.
    pub fn tabs_new_page(&mut self) {
        let Some(key) = (*self.open).clone() else { return };
        let Some(chat) = self.tabs.current.as_ref().and_then(|ws| ws.chat_of(&key)) else { return };
        let page = self.browser.tabs.add_blank(&key);
        self.tabs_edit(|_, set| set.open(Tab::Browser { chat, page }, true, None, None));
    }

    /// Opens the Chat behind the tab in front, or a New Chat when the set has no tab left (`onNewChat`).
    pub(super) fn tabs_show_front(&mut self, ws: &Workspace) {
        let set = self.tabs.set(&ws.key);
        let Some(front) = set.front() else {
            if self.link.open.is_some() {
                self.link_pick(None);
            } else {
                self.tabs_open_new_chat();
            }
            return;
        };
        let chat = front.tab.chat().or_else(|| drafting(self).then(|| super::set::main_chat(&ws.members)).flatten());
        if let Some(chat) = chat {
            self.tabs_open_chat(ws, chat);
        }
    }

    pub(crate) fn tabs_open_chat(&mut self, ws: &Workspace, chat: u64) {
        let key = ws.chat_key(chat);
        if self.open.as_deref() == Some(key.as_str()) {
            return;
        }
        if self.link.open.is_some() {
            self.link_pick(Some(chat));
        } else {
            self.open_chat(&key);
        }
        self.tabs.followed = Some(key);
    }

    /// The close button, a middle click or Close tab: a Chat's tab may ask first or set the Chat aside.
    pub fn tabs_request_close(&mut self, id: &str) {
        let Some(ws) = self.tabs.current.clone() else { return };
        let set = self.tabs.set(&ws.key);
        let Some(Tab::Chat { chat }) = set.get(id).map(|open| open.tab.clone()) else {
            return self.tabs_close(id);
        };
        let running = ws.running.contains(&chat);
        let key = ws.chat_key(chat);
        let title = super::view::chat_title(self, &key);
        match close_action(chat, &ws.members, running) {
            CloseAction::Close => self.tabs_close(id),
            CloseAction::Done => self.tabs_set_aside(id, &key, false),
            CloseAction::ConfirmMain => self.tabs.confirm = Some(Confirm { tab: id.to_owned(), chat: key, title, running: false }),
            CloseAction::ConfirmDone => self.tabs.confirm = Some(Confirm { tab: id.to_owned(), chat: key, title, running: true }),
        }
    }

    /// The close dialog's Close tab.
    pub fn tabs_confirm_close(&mut self) {
        let Some(confirm) = self.tabs.confirm.take() else { return };
        if confirm.running {
            self.tabs_set_aside(&confirm.tab, &confirm.chat, true);
        } else {
            self.tabs_close(&confirm.tab);
        }
    }

    pub fn tabs_cancel_close(&mut self) {
        self.tabs.confirm = None;
    }

    /// Closes tab `id`; a page tab closes its page. Closing the tab in front brings its left neighbour forward.
    pub fn tabs_close(&mut self, id: &str) {
        let Some(ws) = self.tabs.current.clone() else { return };
        let set = self.tabs.set(&ws.key);
        let Some(closing) = set.get(id).cloned() else { return };
        let front = set.active.as_deref() == Some(id);
        if let Tab::Browser { chat, page } = &closing.tab {
            let key = ws.chat_key(*chat);
            self.browser.tabs.close_tab(&key, page);
            if self.browser.tabs.chat(&key).tabs.is_empty() && self.open.as_deref() == Some(key.as_str()) {
                self.close_browser();
            }
        }
        self.tabs_edit(|_, set| set.close(id));
        if front {
            self.tabs_show_front(&ws);
        }
    }

    /// A Chat that lives only as a tab: its tab closes into Done, stopping its turn first when `stop`.
    pub fn tabs_set_aside(&mut self, id: &str, key: &str, stop: bool) {
        let target = self.sidebar.data.locate(key).map(|(at, chat)| (self.sidebar.data.scopes[at].project.scope(), chat)).or_else(|| {
            let link = self.link.open.as_ref()?;
            Some((link.opened.link.scope(), self.tabs.current.as_ref()?.chat_of(key)?))
        });
        if stop && let Some((scope, chat)) = target {
            let _ = crate::workspace::chat::composer::ready_now(self.source.interrupt(scope, chat));
        }
        self.tabs_close(id);
        self.sidebar_done_from_tab(key);
    }

    /// Close other tabs: every tab but `id`, keeping the Chats that live only as tabs.
    pub fn tabs_close_others(&mut self, id: &str) {
        let Some(ws) = self.tabs.current.clone() else { return };
        let keeps = |tab: &super::set::OpenTab| matches!(tab.tab, Tab::Chat { chat } if matches!(close_action(chat, &ws.members, false), CloseAction::Done));
        let closing: Vec<Tab> =
            self.tabs.set(&ws.key).tabs.into_iter().filter(|tab| tab.id() != id && !keeps(tab)).map(|tab| tab.tab).collect();
        for tab in &closing {
            if let Tab::Browser { chat, page } = tab {
                self.browser.tabs.close_tab(&ws.chat_key(*chat), page);
            }
        }
        self.tabs_edit(|_, set| set.close_others(id, keeps));
        self.tabs_show_front(&ws);
    }

    /// Show beside the Chat / Show on its own, for a page tab.
    pub fn tabs_set_beside(&mut self, id: &str, beside: bool) {
        self.tabs_edit(|_, set| set.set_beside(id, beside));
        if self.tabs.staged.as_deref() == Some(id) && id.starts_with("browser:") {
            self.browser.expanded = !beside;
        }
    }

    /// Go to parent Chat.
    pub fn tabs_go_to_parent(&mut self, id: &str) {
        let Some(ws) = self.tabs.current.clone() else { return };
        let Some(parent) = self.tabs.set(&ws.key).get(id).and_then(|open| open.tab.chat()).and_then(|chat| ws.parent_of(chat)) else {
            return;
        };
        let tab = Tab::Chat { chat: parent };
        self.tabs_edit(|_, set| set.open(tab, true, None, Some(false)));
        self.tabs_open_chat(&ws, parent);
    }

    /// The strip's + (`openNewTab`): a New tab in front, after the draft gives way to its Chat.
    pub fn tabs_new_tab(&mut self) {
        if drafting(self) {
            self.composer_close_new_chat();
            if self.link.open.is_some()
                && let Some(ws) = self.tabs.current.clone()
            {
                self.tabs_show_front(&ws);
            }
        }
        let tab = self.tabs.new_tab();
        self.tabs.launch = 0;
        self.tabs_edit(|_, set| set.open(tab, true, None, None));
    }

    /// Puts `tab` where the New tab `id` was, as picking a launch on it does.
    pub fn tabs_replace(&mut self, id: &str, tab: Tab) {
        self.tabs_edit(|_, set| set.replace(id, tab));
    }

    /// Moves tab `id` to `index`, as a drag drops it.
    pub fn tabs_move(&mut self, id: &str, index: usize) {
        let Some(ws) = self.tabs.current.as_ref() else { return };
        let mut set = self.tabs.set(&ws.key);
        if set.move_to(id, index) {
            self.tabs_edit(|_, kept| *kept = set);
        }
    }

    /// The draft tab's close: back to the tab in front, or the last one.
    pub fn tabs_close_draft(&mut self) {
        self.composer_close_new_chat();
        if let Some(ws) = self.tabs.current.clone() {
            let set = self.tabs.set(&ws.key);
            if let Some(id) = set.active.clone().or_else(|| set.tabs.last().map(super::set::OpenTab::id)) {
                self.tabs_select(&id);
            }
        }
    }

    /// A tab's drag along the strip: past another tab's middle, it takes that tab's place.
    pub fn tabs_drag(&mut self, id: &str, drag: &rune::Drag) {
        match drag.phase {
            rune::Phase::Down => {
                self.tabs.drag = Some(Drag { tab: id.to_owned(), moved: false });
            }
            rune::Phase::Move => {
                if drag.dx.abs() < super::view::DRAG_SLOP && !self.tabs.drag.as_ref().is_some_and(|drag| drag.moved) {
                    return;
                }
                let index = self.tabs_drop_index(id, drag);
                if let Some(state) = self.tabs.drag.as_mut() {
                    state.moved = true;
                }
                if let Some(index) = index {
                    self.tabs_move(id, index);
                }
            }
            rune::Phase::Up => self.tabs.drag = None,
        }
    }

    fn tabs_drop_index(&self, id: &str, drag: &rune::Drag) -> Option<usize> {
        let rects = self.tabs.rects.borrow();
        let own = rects.get(id)?;
        let pointer = own[0] + drag.x;
        let set = self.tabs.shown()?;
        let before = set
            .tabs
            .iter()
            .filter(|tab| tab.id() != id)
            .filter_map(|tab| rects.get(&tab.id()))
            .filter(|rect| rect[0] + rect[2] / 2.0 < pointer)
            .count();
        Some(before)
    }

    /// Remembers where a tab was laid out, for drags.
    pub fn tabs_laid_out(&self, id: &str, rect: [f32; 4]) {
        self.tabs.rects.borrow_mut().insert(id.to_owned(), rect);
    }

    /// Whether the tabs run past the strip: All tabs shows while they do.
    pub fn tabs_measured(&mut self, overflow: bool, tx: &mut Tx) {
        if self.tabs.overflow == overflow {
            tx.live_only();
        } else {
            self.tabs.overflow = overflow;
        }
    }
}
