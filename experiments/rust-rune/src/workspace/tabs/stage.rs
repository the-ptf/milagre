use super::set::{OpenTab, Tab};
use super::sync::{enabled, front};
use crate::app::State;
use crate::data::ChatId;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::designs::Page;

pub fn open_chat_id(s: &State) -> Option<ChatId> {
    enabled(s).then_some(())?;
    s.tabs.current.as_ref()?.chat_of(s.open.as_deref()?)
}

impl State {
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
    if let Some((Tab::Designs { page, .. }, beside)) = front.map(|open| (&open.tab, open.beside)) {
        {
            let page = match page.strip_prefix("library:") {
                Some(id) => Page::Library(id.to_owned()),
                None => Page::Canvas,
            };
            let room = crate::workspace::close_room(s);
            s.dock.open(PanelKind::Artifacts, room);
            s.designs_stage(page, !beside);
        }
    }
    if previous.is_some_and(|id| id.starts_with("designs:")) && !matches!(front.map(|open| &open.tab), Some(Tab::Designs { .. })) {
        s.designs.expanded = false;
        s.dock.close(PanelKind::Artifacts);
    }
}
