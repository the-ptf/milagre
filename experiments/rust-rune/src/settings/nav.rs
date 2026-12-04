//! Settings' pages and the sidebar that lists them (`SettingsNav` in `components/Settings.tsx`): the ungrouped
//! pages, Agents, Code, Computers & devices (Phone & sharing, This Mac, then each paired computer), Projects (a tile
//! per recent Project), and Church and About under a line. Voice is not in this window.

use rune::{El, Icon, col, el, row, text};

use super::{Settings, Target};
use crate::app::State;
use crate::data::Project;
use crate::icons::{self, IconSize};
use crate::logic::identity::project_list::project_initial;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_11, TEXT_13, weight};
use crate::ui::{dot, project_tile};

/// The nav column's width.
pub const NAV_WIDTH: f32 = 248.0;

/// A Settings page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Section {
    #[default]
    General,
    Appearance,
    Chat,
    Notifications,
    Keybindings,
    Models,
    Accounts,
    Usage,
    Skills,
    Mcp,
    Secrets,
    Browser,
    Worktrees,
    Devices,
    ThisMac,
    Computer,
    Project,
    Experimental,
    About,
}

impl Section {
    /// The pages with a fixed row, in nav order.
    pub const FIXED: [Section; 17] = [
        Section::General,
        Section::Appearance,
        Section::Chat,
        Section::Notifications,
        Section::Keybindings,
        Section::Models,
        Section::Accounts,
        Section::Usage,
        Section::Skills,
        Section::Mcp,
        Section::Secrets,
        Section::Browser,
        Section::Worktrees,
        Section::Devices,
        Section::ThisMac,
        Section::Experimental,
        Section::About,
    ];

    /// The id `settings-index.ts` files its rows under.
    pub fn id(self) -> &'static str {
        match self {
            Section::General => "general",
            Section::Appearance => "appearance",
            Section::Chat => "chat",
            Section::Notifications => "notifications",
            Section::Keybindings => "keybindings",
            Section::Models => "models",
            Section::Accounts => "accounts",
            Section::Usage => "usage",
            Section::Skills => "skills",
            Section::Mcp => "mcp",
            Section::Secrets => "secrets",
            Section::Browser => "browser",
            Section::Worktrees => "worktrees",
            Section::Devices => "devices",
            Section::ThisMac => "this-mac",
            Section::Computer => "computer",
            Section::Project => "project",
            Section::Experimental => "experimental",
            Section::About => "about",
        }
    }

    pub fn from_id(id: &str) -> Option<Section> {
        Section::FIXED.into_iter().chain([Section::Computer, Section::Project]).find(|s| s.id() == id)
    }

    pub fn title(self) -> &'static str {
        match self {
            Section::General => "General",
            Section::Appearance => "Appearance",
            Section::Chat => "Chat",
            Section::Notifications => "Notifications",
            Section::Keybindings => "Keybindings",
            Section::Models => "Models",
            Section::Accounts => "Accounts",
            Section::Usage => "Usage",
            Section::Skills => "Skills",
            Section::Mcp => "Connectors",
            Section::Secrets => "Secrets",
            Section::Browser => "Browser",
            Section::Worktrees => "Worktrees",
            Section::Devices => "Phone & sharing",
            Section::ThisMac => "This Mac",
            Section::Computer => "Computer",
            Section::Project => "Project",
            Section::Experimental => "Church",
            Section::About => "About",
        }
    }

    pub fn icon(self) -> &'static Icon {
        match self {
            Section::General => &icons::SETTINGS_01,
            Section::Appearance => &icons::PAINT_BOARD,
            Section::Chat => &icons::BUBBLE_CHAT,
            Section::Notifications => &icons::NOTIFICATION_01,
            Section::Keybindings => &icons::KEYBOARD,
            Section::Models => &icons::AI_BRAIN_01,
            Section::Accounts => &icons::USER_CIRCLE,
            Section::Usage => &icons::CHART_COLUMN,
            Section::Skills => &icons::BOOK_OPEN_01,
            Section::Mcp => &icons::PLUG_01,
            Section::Secrets => &icons::LOCK,
            Section::Browser => &icons::GLOBE_02,
            Section::Worktrees => &icons::FOLDER_TREE,
            Section::Devices => &icons::SMARTPHONE,
            Section::ThisMac | Section::Computer => &icons::COMPUTER,
            Section::Project => &icons::FOLDER_01,
            Section::Experimental => &icons::CHURCH,
            Section::About => &icons::INFORMATION_CIRCLE,
        }
    }

    /// The nav heading a page sits under; `None` for the first five and the last two.
    pub fn group(self) -> Option<&'static str> {
        match self {
            Section::Models | Section::Accounts | Section::Usage | Section::Skills | Section::Mcp | Section::Secrets | Section::Browser => {
                Some("Agents")
            }
            Section::Worktrees => Some("Code"),
            Section::Devices | Section::ThisMac | Section::Computer => Some("Computers & devices"),
            Section::Project => Some("Projects"),
            _ => None,
        }
    }

    /// The page's key in the nav.
    pub fn nav_key(self) -> String {
        format!("settings/nav/{}", self.id())
    }
}

fn heading(look: Look, title: &str) -> El {
    text(title).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(look.t.ink3).mx(16.0).mt(12.0).mb(2.0).role("heading").level(6)
}

fn nav_row(look: Look, key: String, label: &str, active: bool, lead: El, trail: Option<El>) -> El {
    let t = look.t;
    let ink = if active { t.ink } else { t.ink2 };
    let mut r = row()
        .key(key)
        .role("tab")
        .label(label)
        .focusable(true)
        .focus_selected(active)
        .checked(active)
        .h(CONTROL_MD)
        .mx(8.0)
        .px(8.0)
        .gap(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(lead)
        .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(ink).grow(1.0).truncate())
        .children(trail);
    r = if active { r.fill(t.hover2) } else { r.hover(t.hover).press(t.hover2) };
    r
}

fn page_row(look: Look, settings: &Settings, section: Section, trail: Option<El>) -> El {
    let active = settings.section == section;
    let ink = if active { look.t.ink } else { look.t.ink2 };
    nav_row(look, section.nav_key(), section.title(), active, icons::glyph(section.icon(), IconSize::S16, ink), trail)
        .on_press(move |s: &mut State| s.settings.go(section, Target::None))
}

/// The nav list under the search field.
pub fn list(look: Look, settings: &Settings, computers: &[(String, String, bool)], projects: &[Project], update_ready: bool) -> El {
    let t = look.t;
    let mut list = col().key("settings/nav").role("tablist").label("Settings").focus_group().pb(12.0);
    let mut group = None;
    for section in Section::FIXED {
        if section == Section::Experimental {
            for (id, name, connected) in computers {
                let target = Target::Computer(id.clone());
                let active = settings.section == Section::Computer && settings.target == target;
                let lead = icons::glyph(&icons::COMPUTER, IconSize::S16, if *connected { t.ink2 } else { t.ink4 });
                list = list.child(
                    nav_row(look, format!("settings/nav/computer/{id}"), name, active, lead, None)
                        .on_press(move |s: &mut State| s.settings.go(Section::Computer, target.clone())),
                );
            }
            if !projects.is_empty() {
                list = list.child(heading(look, "Projects"));
            }
            for project in projects {
                let target = Target::Project(project.path.to_string());
                let active = settings.section == Section::Project && settings.target == target;
                let tile = project_tile(
                    look,
                    &project_initial(&project.name),
                    project.tile.and_then(|tile| rune::color::hex(&tile.to_hex())),
                    16.0,
                );
                list = list.child(
                    nav_row(look, format!("settings/nav/project/{}", project.path), &project.name, active, tile, None)
                        .on_press(move |s: &mut State| s.settings.go(Section::Project, target.clone())),
                );
            }
            list = list.child(el().h(1.0).mx(16.0).my(8.0).fill(t.line));
        }
        if section.group() != group && section.group().is_some() {
            list = list.child(heading(look, section.group().unwrap_or_default()));
        }
        group = section.group();
        let trail = match section {
            Section::ThisMac => Some(dot(t.green, 6.0)),
            Section::About if update_ready => Some(dot(t.accent, 6.0)),
            _ => None,
        };
        list = list.child(page_row(look, settings, section, trail));
    }
    list
}
