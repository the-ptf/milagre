use super::set::{OpenTab, Tab};
use super::sync::{enabled, front};
use crate::app::State;
use crate::data::ChatId;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::{designs::Page, terminal};

pub fn open_chat_id(s: &State) -> Option<ChatId> {
    enabled(s).then_some(())?;
    s.tabs.current.as_ref()?.chat_of(s.open.as_deref()?)
}

pub fn terminal_stage(s: &State) -> Option<bool> {
    let tab = front(s)?;
    matches!(&tab.tab, Tab::Terminal { chat, .. } if Some(*chat) == open_chat_id(s)).then_some(tab.beside)
}

impl State {
    pub fn tabs_open_terminal(&mut self, owner: &str, id: &str) -> bool {
        if !enabled(self) {
            return false;
        }
        let Some(ws) = self.tabs.current.as_ref() else { return false };
        let Some(chat) = ws.chat_of(owner) else { return false };
        let focus = self.open.as_deref() == Some(owner) && !super::sync::drafting(self);
        let terminal = id.to_owned();
        self.tabs_edit(|_, set| set.open(Tab::Terminal { chat, terminal }, focus, None, Some(false)));
        true
    }

    pub fn tabs_keep_terminals(&mut self, owner: &str, keep: impl Fn(&str) -> bool) {
        let Some(ws) = self.tabs.current.as_ref().filter(|ws| ws.chat_of(owner).is_some()).cloned() else { return };
        let set = self.tabs.set(&ws.key);
        let gone: Vec<_> = set
            .tabs
            .iter()
            .filter_map(|open| match &open.tab {
                Tab::Terminal { chat, terminal } if ws.chat_key(*chat) == owner && !keep(terminal) => Some(open.id()),
                _ => None,
            })
            .collect();
        for id in gone {
            self.tabs_close(&id);
        }
    }

    pub fn tabs_close_front_page(&mut self) -> bool {
        let Some(front) = front(self).filter(|open| matches!(open.tab, Tab::Browser { .. })) else { return false };
        self.tabs_close(&front.id());
        true
    }

    pub fn tabs_close_designs(&mut self) -> bool {
        let Some(front) = front(self).filter(|open| matches!(open.tab, Tab::Designs { .. })) else { return false };
        self.tabs_close(&front.id());
        true
    }

    pub fn designs_toggle_expanded(&mut self) {
        if let Some(front) = front(self).filter(|open| matches!(open.tab, Tab::Designs { .. })) {
            self.tabs_set_beside(&front.id(), !front.beside);
        } else {
            self.designs.expanded = !self.designs.expanded;
        }
    }

    pub fn designs_pick_page(&mut self, page: Page) {
        if !self.tabs_open_designs(&page) {
            self.designs_page(page);
        }
    }

    pub fn tabs_open_designs(&mut self, page: &Page) -> bool {
        let Some(chat) = open_chat_id(self) else { return false };
        let page = match page {
            Page::Canvas => "canvas".into(),
            Page::Library(id) => format!("library:{id}"),
            Page::LibraryAll => return false,
        };
        self.tabs_edit(|_, set| set.open(Tab::Designs { chat, page }, true, None, None));
        true
    }
}

pub(super) fn follow(s: &mut State, previous: Option<&str>, front: Option<&OpenTab>) {
    match front.map(|open| (&open.tab, open.beside)) {
        Some((Tab::Terminal { terminal: id, .. }, _)) => terminal::stage(s, id),
        Some((Tab::Designs { page, .. }, beside)) => {
            let page = match page.strip_prefix("library:") {
                Some(id) => Page::Library(id.to_owned()),
                None => Page::Canvas,
            };
            let room = crate::workspace::close_room(s);
            s.dock.open(PanelKind::Artifacts, room);
            s.designs_stage(page, !beside);
        }
        _ => {}
    }
    if previous.is_some_and(|id| id.starts_with("designs:")) && !matches!(front.map(|open| &open.tab), Some(Tab::Designs { .. })) {
        s.designs.expanded = false;
        s.dock.close(PanelKind::Artifacts);
    }
}
