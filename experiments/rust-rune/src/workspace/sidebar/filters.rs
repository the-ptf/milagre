//! The sidebar footer's Filters button and its menu (`FiltersMenu.tsx`): Computers, Projects and Show. The menu opens
//! up from the open sidebar's footer, and beside the rail's with the bottoms aligned.

use rune::{El, el};
use rune_kit::{Kit, Menu, MenuEntry, MenuItem, Placement};

use crate::app::State;
use crate::data::{HostWrite, LOCAL};
use crate::icons;
use crate::logic::lists::chat_row::{CHAT_ROW_FIELDS, ChatRowField};
use crate::logic::lists::order::ChatOrder;
use crate::theme::Look;
use crate::theme::metrics::CONTROL_MD;
use crate::ui::button::{IconButton, IconSide};
use crate::ui::dot;

use super::list::Grouping;
use super::state::RowStyle;

pub const FILTERS_MENU: &str = "sidebar/filters-menu";
/// The Filters dot (`top-1 right-1 size-1.5`) inside its 32 point button.
pub const FILTERS_DOT: f32 = 6.0;
pub const FILTERS_DOT_INSET: f32 = 4.0;
/// The Filters panel's width (`MAIN_WIDTH`) and its submenus' (`SUB_WIDTH`).
pub const FILTERS_WIDTH: f32 = 232.0;
pub const COMPUTERS_WIDTH: f32 = 272.0;
pub const PROJECTS_WIDTH: f32 = 256.0;
pub const SHOW_WIDTH: f32 = 208.0;
/// The panel opens 6 points over the footer's Filters button at its left edge, or 8 points right of the rail's
/// (`panelPosition`).
pub const FILTERS_MENU_GAP: f32 = 6.0;
pub const FILTERS_RAIL_GAP: f32 = 8.0;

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

/// The Filters button, with a dot while a paired computer is away (orange) or Filters hides something (accent), and
/// its glyph in ink while it hides something.
pub fn button(s: &State, look: Look) -> El {
    let t = look.t;
    let button = IconButton::new("sidebar/filters", &icons::FILTER, "Filters")
        .size(IconSide::S32)
        .tooltip(filters_label(s.sidebar.prefs.hidden_computers.len(), s.sidebar_hidden_projects()))
        .expanded(s.sidebar.filters.is_some())
        .inked(s.sidebar_filtered())
        .on_press(|s: &mut State, _| s.sidebar_open_filters())
        .build(look);
    let mut anchor = el().key(format!("{FILTERS_MENU}-trigger")).child(button);
    let away = s.sidebar_offers_computers() && s.sidebar_computer_away();
    if away || s.sidebar_filtered() {
        anchor = anchor.child(
            dot(if away { t.orange } else { t.accent }, FILTERS_DOT)
                .absolute(CONTROL_MD - FILTERS_DOT_INSET - FILTERS_DOT, FILTERS_DOT_INSET)
                .key("sidebar/filters-dot"),
        );
    }
    anchor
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

/// The open Filters menu, over its button in the footer or beside it on the rail. Projects, the tallest, grows up.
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
    let (placement, gap) = if *s.sidebar_open { (Placement::TopStart, FILTERS_MENU_GAP) } else { (Placement::RightEnd, FILTERS_RAIL_GAP) };
    let mut menu = Menu::new(FILTERS_MENU)
        .open(true)
        .label("Filters")
        .placement(placement)
        .gutter(gap)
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
    let projects = sub(projects, open, projects_menu(s)).submenu_placement(Placement::RightEnd);
    let _ = menu.item(projects).item(sub(show_spec, open, fields)).build(kit, layer);
}
