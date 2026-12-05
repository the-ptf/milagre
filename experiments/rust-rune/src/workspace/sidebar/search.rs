//! The sidebar's top row (`SidebarSearchRow.tsx`): the Search field (Escape clears it, then leaves it), Filters, Add
//! Project and New chat; and the Filters menu (`FiltersMenu.tsx`): Computers, Projects and Show.

use rune::{El, PointerPress, el, row};
use rune_kit::{Kit, MenuEntry, MenuItem, TextInput, context_menu};

use crate::app::State;
use crate::data::{HostWrite, LOCAL};
use crate::icons::{self, IconSize};
use crate::logic::lists::chat_row::{CHAT_ROW_FIELDS, ChatRowField};
use crate::logic::lists::order::ChatOrder;
use crate::theme::Look;
use crate::theme::metrics::CONTROL_MD;
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::ui::{dot, icon_button};

use super::list::Grouping;
use super::state::RowStyle;

/// The row's height (`h-9`), its side margin (`mx-2`), the gap between its controls (`gap-0.5`) and the space under
/// it (`mb-1`).
pub const SEARCH_ROW: f32 = 36.0;
pub const SEARCH_PAD_X: f32 = 8.0;
pub const SEARCH_GAP: f32 = 2.0;
pub const SEARCH_MARGIN_BOTTOM: f32 = 4.0;
/// The field's height (`size={32}`).
pub const SEARCH_FIELD: f32 = 32.0;
/// The Filters dot (`top-1 right-1 size-1.5`) inside its 32 point button.
pub const FILTERS_DOT: f32 = 6.0;
pub const FILTERS_DOT_INSET: f32 = 4.0;
/// The Filters panel's width (`MAIN_WIDTH`) and its submenus' (`SUB_WIDTH`).
pub const FILTERS_WIDTH: f32 = 232.0;
pub const COMPUTERS_WIDTH: f32 = 272.0;
pub const PROJECTS_WIDTH: f32 = 256.0;
pub const SHOW_WIDTH: f32 = 208.0;
/// The panel opens 6 points under the Filters button, at its left edge.
pub const FILTERS_MENU_GAP: f32 = 6.0;

/// The Filters button's left edge in the window: the third control from the sidebar card's right.
pub fn filters_menu_x(s: &State) -> f32 {
    crate::workspace::sidebar_right(s) - SEARCH_PAD_X - 3.0 * CONTROL_MD - 2.0 * SEARCH_GAP
}
/// The word desktop copy uses for this computer (`ThisComputer`).
pub const THIS_COMPUTER: &str = "This Mac";

impl State {
    pub fn sidebar_open_filters(&mut self) {
        self.sidebar.filters = if self.sidebar.filters.is_some() { None } else { Some(None) };
    }

    pub fn sidebar_close_filters(&mut self) {
        self.sidebar.filters = None;
    }

    /// Settings › Chat list: One list or Grouped by Project.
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

    /// Settings › Appearance › Sidebar rows.
    pub fn sidebar_set_style(&mut self, style: RowStyle) {
        self.sidebar.style = style;
        self.sidebar.prefs.all_folded = style == RowStyle::TitleFirst;
        self.sidebar.refresh();
    }

    /// How many Projects Filters hides.
    pub fn sidebar_hidden_projects(&self) -> usize {
        self.sidebar.data.scopes.iter().filter(|scope| !scope.project.is_chats_home() && scope.project.hidden).count()
    }

    /// Whether Filters narrows the list (`filtering`: a hidden Project or computer).
    pub fn sidebar_filtered(&self) -> bool {
        !self.sidebar.prefs.hidden_computers.is_empty() || self.sidebar_hidden_projects() > 0
    }

    /// Whether a paired computer is away (`anyAway`: the orange dot).
    pub fn sidebar_computer_away(&self) -> bool {
        self.sidebar.data.computers.computers.iter().any(|computer| computer.state != crate::data::ComputerState::Online)
    }

    fn sidebar_offers_computers(&self) -> bool {
        !self.sidebar.data.computers.computers.is_empty()
    }
}

/// The Filters button's tooltip (`filtersLabel`).
pub fn filters_label(computers: usize, projects: usize) -> String {
    let mut parts = Vec::new();
    if computers > 0 {
        parts.push(format!("{computers} {} hidden", if computers == 1 { "computer" } else { "computers" }));
    }
    if projects > 0 {
        parts.push(format!("{projects} {} hidden", if projects == 1 { "Project" } else { "Projects" }));
    }
    if parts.is_empty() { "Filters".to_owned() } else { format!("Filters ({})", parts.join(", ")) }
}

fn search_field(s: &State, look: Look, kit: &Kit) -> El {
    let t = look.t;
    let mut field = TextInput::new(&s.sidebar.search)
        .placeholder("Search")
        .label("Search Chats")
        .plain()
        .leading_icon(&icons::SEARCH_01)
        .height(SEARCH_FIELD)
        .width(None)
        .text_style(look.sidebar(weight(TEXT_13, REGULAR)))
        .on_edit(|s: &mut State| &mut s.sidebar.search)
        .on_change(|s: &mut State, _| s.sidebar_search_changed())
        .on_key(|s: &mut State, key: &rune::KeyEvent, tx| {
            if key.key != rune::Key::Escape {
                return false;
            }
            if s.sidebar.search.text.is_empty() {
                tx.blur();
            } else {
                s.sidebar_clear_search();
            }
            true
        });
    if !s.sidebar.search.text.is_empty() {
        field = field.trailing(
            row()
                .key("sidebar/search-clear")
                .role("button")
                .label("Clear search")
                .press_color(t.ink)
                .on_press(|s: &mut State| s.sidebar_clear_search())
                .child(icons::glyph(&icons::CANCEL_01, IconSize::S14, t.ink3)),
        );
    }
    field.build(kit)
}

/// The search field, Filters, Add Project and New chat.
pub fn view(s: &State, look: Look, kit: &Kit) -> El {
    let t = look.t;
    let open = s.sidebar.filters.is_some();
    let mut button = icon_button(look, "sidebar/filters", &icons::FILTER, "Filters", CONTROL_MD)
        .help(filters_label(s.sidebar.prefs.hidden_computers.len(), s.sidebar_hidden_projects()))
        .expanded(open)
        .on_press(|s: &mut State| s.sidebar_open_filters());
    if open {
        button = button.fill(t.hover2);
    }
    let mut filters = el().key("sidebar/filters-anchor").child(button);
    let away = s.sidebar_offers_computers() && s.sidebar_computer_away();
    if away || s.sidebar_filtered() {
        filters = filters.child(
            dot(if away { t.orange } else { t.accent }, FILTERS_DOT)
                .absolute(CONTROL_MD - FILTERS_DOT_INSET - FILTERS_DOT, FILTERS_DOT_INSET)
                .key("sidebar/filters-dot"),
        );
    }
    row()
        .key("sidebar/search-row")
        .h(SEARCH_ROW)
        .mx(SEARCH_PAD_X)
        .mb(SEARCH_MARGIN_BOTTOM)
        .gap(SEARCH_GAP)
        .items_center()
        .child(el().key("sidebar/search").grow(1.0).shrink().min_w(0.0).child(search_field(s, look, kit)))
        .child(filters)
        .child(
            icon_button(look, "sidebar/add-project", &icons::FOLDER_ADD, "Add Project", CONTROL_MD)
                .on_press(|s: &mut State| s.dialogs.open_add_project()),
        )
        .child(
            icon_button(look, "sidebar/new-chat", &icons::PENCIL_EDIT_02, "New chat", CONTROL_MD)
                .on_press_tx(|s: &mut State, tx: &mut rune::Tx| s.run_command(crate::platform::commands::Command::NewChat, tx)),
        )
}

struct Sub {
    id: &'static str,
    icon: &'static rune::Icon,
    label: &'static str,
    hidden: usize,
    width: f32,
}

fn sub(spec: Sub, open: Option<&'static str>, entries: Vec<MenuEntry>) -> MenuItem {
    let id = spec.id;
    let mut item = MenuItem::new(spec.label)
        .key(format!("filters/{id}"))
        .icon(spec.icon)
        .submenu(entries, open == Some(id))
        .submenu_min_width(spec.width)
        .on_submenu(move |s: &mut State, on| {
            if let Some(sub) = s.sidebar.filters.as_mut() {
                *sub = if on { Some(id) } else { sub.filter(|at| *at != id) };
            }
        })
        .on_select(move |s: &mut State| {
            if let Some(sub) = s.sidebar.filters.as_mut() {
                *sub = Some(id);
            }
        });
    if spec.hidden > 0 {
        item = item.badge(format!("{} hidden", spec.hidden));
    }
    item
}

fn check(key: String, label: impl Into<String>, on: bool, f: impl Fn(&mut State) + 'static) -> MenuItem {
    MenuItem::new(label).key(key).checked(on).on_select(f)
}

fn field_icon(field: ChatRowField) -> &'static rune::Icon {
    match field {
        ChatRowField::Computer => &icons::LAPTOP,
        ChatRowField::PullRequests => &icons::GIT_PULL_REQUEST,
        ChatRowField::LinearIssue => &icons::LOGO_LINEAR_MONO,
        ChatRowField::Branch => &icons::GIT_BRANCH,
        ChatRowField::Diff => &icons::PLUS_MINUS_01,
        ChatRowField::LastActivity => &icons::CLOCK_01,
    }
}

fn computers_menu(s: &State) -> Vec<MenuEntry> {
    let computers = &s.sidebar.data.computers;
    let mut entries: Vec<MenuEntry> = computers
        .ids()
        .into_iter()
        .map(|id| {
            let shown = !s.sidebar.prefs.hidden_computers.contains(id.as_ref());
            let name = computers.name_of(&id).to_string();
            let line = if id.as_ref() == LOCAL {
                THIS_COMPUTER
            } else if computers.is_offline(&id) {
                "Offline"
            } else {
                "Connected"
            };
            let tip =
                if shown { format!("Hide {name}'s Projects from the sidebar") } else { format!("Show {name}'s Projects in the sidebar") };
            let key = format!("filters/computer-{id}");
            MenuEntry::item(
                check(key, name, shown, move |s: &mut State| s.sidebar_set_computer_hidden(&id, shown)).description(line).a11y_label(tip),
            )
        })
        .collect();
    entries.push(MenuEntry::Separator);
    entries.push(MenuEntry::item(MenuItem::new("Add computer").key("filters/add-computer").icon(&icons::ADD_01).on_select(
        |s: &mut State| {
            s.sidebar_close_filters();
            s.sidebar_send(HostWrite::AddComputer);
        },
    )));
    entries
}

fn projects_menu(s: &State) -> Vec<MenuEntry> {
    let data = &s.sidebar.data;
    let current = s.open.as_deref().and_then(|key| data.locate(key)).map(|(scope, _)| scope);
    let mut entries = Vec::new();
    for id in data.computers.ids() {
        let rows: Vec<MenuEntry> = data
            .scopes
            .iter()
            .enumerate()
            .filter(|(_, scope)| !scope.project.is_chats_home() && scope.project.computer == id)
            .map(|(at, scope)| {
                let shown = !scope.project.hidden;
                let mut item = check(format!("filters/project-{at}"), scope.project.name.to_string(), shown, move |s: &mut State| {
                    s.sidebar_set_project_hidden(at, shown)
                });
                if current == Some(at) {
                    item = item.badge("Open");
                }
                MenuEntry::item(item)
            })
            .collect();
        if rows.is_empty() {
            continue;
        }
        let name = data.computers.name_of(&id);
        entries.push(MenuEntry::Label(if id.as_ref() == LOCAL { format!("{name} · {THIS_COMPUTER}") } else { name.to_string() }));
        entries.extend(rows);
    }
    entries
}

/// The open Filters menu, under its button.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some(open) = s.sidebar.filters else { return };
    let show = s.sidebar.show;
    let multi = s.sidebar.data.computers.ids().len() > 1;
    let fields = CHAT_ROW_FIELDS
        .iter()
        .filter(|(field, _)| *field != ChatRowField::Computer || multi)
        .map(|(field, label)| {
            let (field, on) = (*field, show.get(*field));
            MenuEntry::item(
                check(format!("filters/show-{}", field.id()), *label, on, move |s: &mut State| s.sidebar_set_field(field, !on))
                    .icon(field_icon(field)),
            )
        })
        .collect();
    let at = PointerPress { x: filters_menu_x(s), y: crate::workspace::CHROME_HEIGHT + SEARCH_ROW + FILTERS_MENU_GAP };
    let mut menu = context_menu("sidebar/filters-menu", el().key("sidebar/filters-menu-anchor").size(0.0, 0.0), Some(at))
        .label("Filters")
        .min_width(FILTERS_WIDTH)
        .on_close(|s: &mut State| s.sidebar_close_filters());
    if s.sidebar_offers_computers() {
        let spec = Sub {
            id: "computers",
            icon: &icons::LAPTOP,
            label: "Computers",
            hidden: s.sidebar.prefs.hidden_computers.len(),
            width: COMPUTERS_WIDTH,
        };
        menu = menu.item(sub(spec, open, computers_menu(s)));
    }
    let projects =
        Sub { id: "projects", icon: &icons::FOLDER_01, label: "Projects", hidden: s.sidebar_hidden_projects(), width: PROJECTS_WIDTH };
    let show_spec = Sub { id: "show", icon: &icons::VIEW, label: "Show", hidden: 0, width: SHOW_WIDTH };
    let menu = menu.item(sub(projects, open, projects_menu(s))).item(sub(show_spec, open, fields));
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}
