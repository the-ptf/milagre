//! The sidebar's snapshot scenes (`snapshot::SCENES`): one per state the package draws.

use rune::{PointerPress, TextEdit};

use super::drag::{DragState, DropTarget};
use super::links::PickMode;
use super::list::Grouping;
use super::state::OpenMenu;
use crate::app::State;
use crate::logic::lists::order::DropZone;

const PINNED: &str = "/fixture/milagre-ade#55";
const PARENT: &str = "/fixture/milagre-ade#74";
const PLAIN: &str = "/fixture/milagre-ade#73";
const OTHER: &str = "/fixture/milagre-ade#72";
const MENU_AT: PointerPress = PointerPress { x: 180.0, y: 300.0 };

pub fn menu(s: &mut State) {
    s.sidebar.menu = Some(OpenMenu { key: PLAIN.into(), at: MENU_AT, submenu: None });
}

pub fn menu_open_in(s: &mut State) {
    s.sidebar.menu = Some(OpenMenu { key: PLAIN.into(), at: MENU_AT, submenu: Some("open-in") });
}

pub fn rename(s: &mut State) {
    let title = s.sidebar.row(PLAIN).map(|row| row.title.clone()).unwrap_or_default();
    s.sidebar.renaming = Some((PLAIN.into(), TextEdit::new(title)));
}

pub fn toast(s: &mut State) {
    s.sidebar_done(OTHER);
}

pub fn group_project(s: &mut State) {
    s.sidebar_set_grouping(Grouping::Project);
    s.sidebar_toggle_group(&format!("project:{}", super::list::CHATS_GROUP_ID));
}

pub fn scope_menu(s: &mut State) {
    group_project(s);
    s.sidebar_toggle_scope_menu("project:github.com/the-ptf/milagre-ade");
}

pub fn remove_project(s: &mut State) {
    group_project(s);
    s.sidebar.removing = Some(super::scope::Removing { scope: "/fixture/milagre-ade".into(), name: "milagre-ade".into() });
}

pub fn new_menu(s: &mut State) {
    s.sidebar.new_menu = true;
}

pub fn rail_filters(s: &mut State) {
    *s.sidebar_open = false;
    s.sidebar.filters = Some(None);
}

pub fn done_open(s: &mut State) {
    s.sidebar.done_open = true;
}

pub fn link_popover(s: &mut State) {
    s.sidebar_ask_link(PLAIN, OTHER, 300.0);
}

pub fn link_picker(s: &mut State) {
    s.sidebar_pick_link(PLAIN, PickMode::Link, 300.0);
}

pub fn drag(s: &mut State) {
    s.sidebar.drag = Some(DragState {
        key: PLAIN.into(),
        keyboard: false,
        target: Some(DropTarget { key: PINNED.into(), zone: DropZone::Before }),
        top: 0.0,
    });
}

pub fn drag_link(s: &mut State) {
    s.sidebar.drag = Some(DragState {
        key: PLAIN.into(),
        keyboard: false,
        target: Some(DropTarget { key: OTHER.into(), zone: DropZone::On }),
        top: 0.0,
    });
}

pub fn hidden(s: &mut State) {
    s.sidebar_set_computer_hidden("atlas-mini", true);
}

pub fn filters(s: &mut State) {
    s.sidebar.filters = Some(Some("show"));
}

pub fn filters_projects(s: &mut State) {
    s.sidebar.filters = Some(Some("projects"));
}

pub fn filters_computers(s: &mut State) {
    s.sidebar.filters = Some(Some("computers"));
}

pub fn pin_zone(s: &mut State) {
    for key in ["/fixture/milagre-ade#62", "/fixture/milagre-ade#55"] {
        s.sidebar_pin_at(key, None);
    }
    s.sidebar_begin_drag(OTHER, false);
}

/// Rows whose second lines hold more than the sidebar is wide: long names, a Linear issue, a diff, a
/// computer, a PR and a count of Subchats.
pub fn long_lines(s: &mut State) {
    use super::list::{Entry, PrBadge};
    use crate::logic::prs::blockers::{PrIcon, PrTone};
    s.sidebar.show.computer = true;
    s.sidebar.show.linear_issue = true;
    s.sidebar.show.diff = true;
    for (n, entry) in std::rc::Rc::make_mut(&mut s.sidebar.lists).entries.iter_mut().enumerate() {
        let Entry::Chat { row, .. } = entry else { continue };
        row.project = "northwind-harbour-logistics-monorepo".into();
        row.computer = "Harbor office long-named studio computer".into();
        row.diff = Some((1204, 87));
        row.linear = Some("NWH-1042".into());
        row.prs =
            vec![PrBadge { number: Some(1471), icon: PrIcon::Ready, tone: PrTone::Green, description: "Ready to merge".into() }; 1 + n % 2];
        row.offline = n % 3 == 0;
    }
}

/// Angelo off: the list's first row starts 8 points under the card's top edge (`.sidebar-scroll:first-child`).
pub fn no_angelo(s: &mut State) {
    s.angelo.asked = true;
    s.angelo.snapshot.enabled = false;
}

/// The menu a right-click on the sidebar's empty space opens, over the footer.
pub fn layout_menu(s: &mut State) {
    s.sidebar_open_layout_menu(PointerPress { x: 150.0, y: 700.0 });
}

/// Two Chats asleep, one with its Subchats, in the Snoozed section above Done.
pub fn snoozed(s: &mut State) {
    let now = s.sidebar_clock();
    s.sidebar_snooze(OTHER, now + 95 * 60_000);
    s.sidebar_snooze(PARENT, now + 26 * 3_600_000);
}

/// The collapsed rail with the card of a Chat that has Subchats, listing them.
pub fn rail_card(s: &mut State) {
    *s.sidebar_open = false;
    super::rail::open_card(s, PARENT);
}

/// Free order, a Chat held over a place: the rows below it have slid down to open a gap.
pub fn free_drag(s: &mut State) {
    s.settings_change(|store| store.chat_order = "free".into());
    s.sidebar_begin_drag(OTHER, false);
    if let Some(drag) = s.sidebar.drag.as_mut() {
        drag.target = Some(DropTarget { key: PLAIN.into(), zone: DropZone::Before });
    }
    s.sidebar_sync_gap();
}
