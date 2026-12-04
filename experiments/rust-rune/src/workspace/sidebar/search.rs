//! The sidebar's top row (`SidebarSearchRow.tsx`): the Search field (Escape clears it), Filters, Add Project and
//! New chat; and the Filters menu: what a row shows, how the list groups and orders, the row style, and which
//! computers and hidden Projects it lists.

use rune::{El, PointerPress, el, row};
use rune_kit::{Kit, MenuEntry, MenuItem, TextInput, context_menu};

use crate::app::State;
use crate::data::HostWrite;
use crate::icons;
use crate::logic::lists::chat_row::CHAT_ROW_FIELDS;
use crate::logic::lists::order::ChatOrder;
use crate::theme::Look;
use crate::theme::metrics::CONTROL_MD;
use crate::ui::{dot, icon_button};

use super::list::Grouping;
use super::state::RowStyle;

/// The row's height (`h-9`).
pub const SEARCH_ROW: f32 = 36.0;
pub const SEARCH_PAD_X: f32 = 8.0;
/// Where the Filters menu opens: under the Filters button.
pub const FILTERS_MENU_X: f32 = super::SIDEBAR_WIDTH - 84.0;

impl State {
    pub fn sidebar_open_filters(&mut self) {
        self.sidebar.filters = Some(None);
    }

    pub fn sidebar_close_filters(&mut self) {
        self.sidebar.filters = None;
    }

    pub fn sidebar_set_grouping(&mut self, grouping: Grouping) {
        self.sidebar.prefs.grouping = grouping;
        self.sidebar.rewind = true;
        self.sidebar.refresh();
    }

    pub fn sidebar_set_order(&mut self, order: ChatOrder) {
        self.sidebar.prefs.order = order;
        self.sidebar.rewind = true;
        self.sidebar.refresh();
    }

    pub fn sidebar_set_style(&mut self, style: RowStyle) {
        self.sidebar.style = style;
    }

    pub fn sidebar_toggle_show_hidden(&mut self) {
        self.sidebar.prefs.show_hidden = !self.sidebar.prefs.show_hidden;
        self.sidebar.refresh();
    }

    /// Whether Filters narrows the list (the dot on its button).
    pub fn sidebar_filtered(&self) -> bool {
        !self.sidebar.prefs.hidden_computers.is_empty() || self.sidebar.prefs.grouping != Grouping::None || self.sidebar.prefs.show_hidden
    }
}

/// The search field, Filters, Add Project and New chat.
pub fn view(s: &State, look: Look, kit: &Kit) -> El {
    let field = TextInput::new(&s.sidebar.search)
        .placeholder("Search")
        .label("Search Chats")
        .leading_icon(&icons::SEARCH_01)
        .width(None)
        .on_edit(|s: &mut State| &mut s.sidebar.search)
        .on_change(|s: &mut State, _| s.sidebar_search_changed())
        .on_key(|s: &mut State, key: &rune::KeyEvent, _| {
            if key.key == rune::Key::Escape && !s.sidebar.search.text.is_empty() {
                s.sidebar_clear_search();
                return true;
            }
            false
        })
        .build(kit);
    let mut filters = el().key("sidebar/filters-anchor").child(
        icon_button(look, "sidebar/filters", &icons::FILTER, "Filters", CONTROL_MD).on_press(|s: &mut State| s.sidebar_open_filters()),
    );
    if s.sidebar_filtered() {
        filters = filters.child(dot(look.t.accent, 6.0).absolute(21.0, 6.0).key("sidebar/filters-dot"));
    }
    row()
        .key("sidebar/search-row")
        .h(SEARCH_ROW)
        .mx(SEARCH_PAD_X)
        .gap(2.0)
        .items_center()
        .child(el().key("sidebar/search").grow(1.0).shrink().min_w(0.0).child(field))
        .child(filters)
        .child(
            icon_button(look, "sidebar/add-project", &icons::FOLDER_ADD, "Add Project", CONTROL_MD)
                .on_press(|s: &mut State| s.sidebar_send(HostWrite::AddProject)),
        )
        .child(
            icon_button(look, "sidebar/new-chat", &icons::PENCIL_EDIT_02, "New chat", CONTROL_MD)
                .on_press(|s: &mut State| s.sidebar_send(HostWrite::NewChat)),
        )
}

fn sub(id: &'static str, label: &str, open: Option<&'static str>, entries: Vec<MenuEntry>) -> MenuItem {
    MenuItem::new(label).key(format!("filters/{id}")).submenu(entries, open == Some(id)).on_submenu(move |s: &mut State, on| {
        if let Some(sub) = s.sidebar.filters.as_mut() {
            *sub = if on { Some(id) } else { sub.filter(|at| *at != id) };
        }
    })
}

fn check(key: String, label: impl Into<String>, on: bool, f: impl Fn(&mut State) + 'static) -> MenuEntry {
    MenuEntry::item(MenuItem::new(label).key(key).checked(on).on_select(f))
}

/// The open Filters menu, under its button.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some(open) = s.sidebar.filters else { return };
    let show = s.sidebar.show;
    let fields = CHAT_ROW_FIELDS
        .iter()
        .map(|(field, label)| {
            let (field, on) = (*field, show.get(*field));
            check(format!("filters/show-{}", field.id()), *label, on, move |s: &mut State| s.sidebar_set_field(field, !on))
        })
        .collect();
    let grouping = s.sidebar.prefs.grouping;
    let groups =
        [(Grouping::None, "None", "none"), (Grouping::Project, "Project", "project"), (Grouping::Computer, "Computer", "computer")]
            .into_iter()
            .map(|(value, label, id)| {
                check(format!("filters/group-{id}"), label, grouping == value, move |s: &mut State| s.sidebar_set_grouping(value))
            })
            .collect();
    let order = s.sidebar.prefs.order;
    let orders = [(ChatOrder::Recent, "Latest message", "recent"), (ChatOrder::Created, "Created", "created")]
        .into_iter()
        .map(|(value, label, id)| {
            check(format!("filters/order-{id}"), label, order == value, move |s: &mut State| s.sidebar_set_order(value))
        })
        .collect();
    let style = s.sidebar.style;
    let styles = [(RowStyle::TitleFirst, "Title first", "title-first"), (RowStyle::Classic, "Classic", "classic")]
        .into_iter()
        .map(|(value, label, id)| {
            check(format!("filters/style-{id}"), label, style == value, move |s: &mut State| s.sidebar_set_style(value))
        })
        .collect();
    let computers = s
        .sidebar
        .data
        .computers
        .ids()
        .into_iter()
        .map(|id| {
            let shown = !s.sidebar.prefs.hidden_computers.contains(id.as_ref());
            let name = s.sidebar.data.computers.name_of(&id).to_string();
            let key = format!("filters/computer-{id}");
            check(key, name, shown, move |s: &mut State| s.sidebar_set_computer_hidden(&id, shown))
        })
        .collect();
    let projects = s
        .sidebar
        .data
        .scopes
        .iter()
        .enumerate()
        .filter(|(_, scope)| !scope.project.is_chats_home())
        .map(|(at, scope)| {
            let hidden = scope.project.hidden;
            check(format!("filters/project-{at}"), scope.project.name.to_string(), !hidden, move |s: &mut State| {
                s.sidebar_set_project_hidden(at, !hidden)
            })
        })
        .collect();
    let show_hidden = s.sidebar.prefs.show_hidden;
    let at = PointerPress { x: FILTERS_MENU_X, y: super::super::TOP_ROW + SEARCH_ROW };
    let menu = context_menu("sidebar/filters-menu", el().key("sidebar/filters-menu-anchor").size(0.0, 0.0), Some(at))
        .label("Filters")
        .min_width(220.0)
        .on_close(|s: &mut State| s.sidebar_close_filters())
        .item(sub("show", "Show", open, fields))
        .item(sub("group", "Group by", open, groups))
        .item(sub("order", "Sort by", open, orders))
        .item(sub("style", "Rows", open, styles))
        .separator()
        .item(sub("computers", "Computers", open, computers))
        .item(sub("projects", "Projects", open, projects))
        .item(
            MenuItem::new("Show hidden Projects")
                .key("filters/show-hidden")
                .checked(show_hidden)
                .on_select(|s: &mut State| s.sidebar_toggle_show_hidden()),
        );
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}
