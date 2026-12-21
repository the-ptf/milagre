//! Settings' pages and the sidebar that lists them (`SettingsNav` in `components/Settings.tsx`): the ungrouped
//! pages, Agents, Code, Computers & devices (Phone & sharing, This Mac, then each paired computer), Projects (a tile
//! per recent Project), and Church and About under a line.

use rune::{Color, El, Icon, col, el, row, text};

use super::{Settings, Target};
use crate::app::State;
use crate::data::Project;
use crate::icons::{self, IconSize};
use crate::logic::identity::project_list::project_initial;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_10, TEXT_11, TEXT_13, weight};
use crate::ui::dot;
use crate::ui::motion::Press;

/// The nav column's width.
pub const NAV_WIDTH: f32 = 248.0;

/// A Settings page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Section {
    #[default]
    General,
    Appearance,
    Chat,
    Voice,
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
    Fleet,
    Computer,
    Project,
    Experimental,
    About,
}

impl Section {
    /// The pages with a fixed row, in nav order.
    pub const FIXED: [Section; 19] = [
        Section::General,
        Section::Appearance,
        Section::Chat,
        Section::Voice,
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
        Section::Fleet,
        Section::Experimental,
        Section::About,
    ];

    /// The id `settings-index.ts` files its rows under.
    pub fn id(self) -> &'static str {
        match self {
            Section::General => "general",
            Section::Appearance => "appearance",
            Section::Chat => "chat",
            Section::Voice => "voice",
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
            Section::Fleet => "fleet",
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
            Section::Voice => "Voice",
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
            Section::Fleet => "Devices",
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
            Section::Voice => &icons::MIC_01,
            Section::Notifications => &icons::NOTIFICATION_01,
            Section::Keybindings => &icons::KEYBOARD,
            Section::Models => &icons::AI_BRAIN_01,
            Section::Accounts => &icons::USER_CIRCLE,
            Section::Usage => &icons::CHART_COLUMN,
            Section::Skills => &icons::BOOK_OPEN_01,
            Section::Mcp => &icons::PLUG_01,
            Section::Secrets => &icons::KEY_01,
            Section::Browser => &icons::GLOBE_02,
            Section::Worktrees => &icons::FOLDER_TREE,
            Section::Devices => &icons::SMARTPHONE,
            Section::ThisMac => &icons::LAPTOP,
            Section::Fleet => &icons::COMPUTER,
            Section::Computer => &icons::COMPUTER,
            Section::Project => &icons::FOLDER_01,
            Section::Experimental => &icons::CHURCH,
            Section::About => &icons::INFORMATION_CIRCLE,
        }
    }

    /// The nav heading a page sits under; `None` for the first six and the last two.
    pub fn group(self) -> Option<&'static str> {
        match self {
            Section::Models | Section::Accounts | Section::Usage | Section::Skills | Section::Mcp | Section::Secrets | Section::Browser => {
                Some("Agents")
            }
            Section::Worktrees => Some("Code"),
            Section::Devices | Section::ThisMac | Section::Fleet | Section::Computer => Some("Computers & devices"),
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
    row()
        .h(24.0)
        .mx(8.0)
        .mt(12.0)
        .mb(2.0)
        .px(8.0)
        .center_y()
        .role("heading")
        .level(6)
        .label(title)
        .child(text(title).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(look.t.ink3))
}

/// A computer's glyph: the computer with its presence dot on the bottom-right corner, ringed in the nav's colour.
pub fn computer_dot(look: Look, ink: Color, connected: bool) -> El {
    let tone = if connected { look.t.green } else { look.t.ink4 };
    el().w(16.0)
        .h(16.0)
        .a11y_hidden()
        .child(icons::glyph(&icons::COMPUTER, IconSize::S16, ink))
        .child(el().absolute(8.0, 8.0).w(12.0).h(12.0).radius(6.0).fill(tone).border(2.0, look.t.page))
}

/// A Project's glyph: its initial on an ink tile.
pub fn project_glyph(look: Look, name: &str, side: f32, radius: f32) -> El {
    row()
        .w(side)
        .h(side)
        .radius(radius)
        .fill(look.t.ink)
        .center()
        .a11y_hidden()
        .child(text(project_initial(name)).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(look.t.surface).nowrap())
}

fn nav_row(look: Look, key: String, label: &str, active: bool, lead: El, badge: Option<El>) -> El {
    let t = look.t;
    let ink = if active { t.ink } else { t.ink2 };
    let r = row()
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
        .child(el().w(16.0).h(16.0).center().child(lead))
        .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(ink).grow(1.0).min_w(0.0).truncate())
        .children(badge);
    if active { r.fill(t.hover2) } else { r.hover(t.hover).press_now(t.hover2) }
}

fn page_row(look: Look, settings: &Settings, section: Section, badge: Option<El>) -> El {
    let active = settings.section == section;
    let ink = if active { look.t.ink } else { look.t.ink2 };
    nav_row(look, section.nav_key(), section.title(), active, icons::glyph(section.icon(), IconSize::S16, ink), badge)
        .on_press(move |s: &mut State| s.settings_go(section, Target::None))
}

/// This computer's row label: "This Mac" names itself, a named computer says which one this is.
pub fn this_mac_label(name: &str) -> String {
    let name = name.trim();
    if name.is_empty() || name.eq_ignore_ascii_case("this mac") { "This Mac".into() } else { format!("{name} (this Mac)") }
}

/// What Fleet changes in the nav: its row, the count of requests on it and whether it stands in for Phone & sharing
/// and This Mac.
#[derive(Clone, Copy, Debug, Default)]
pub struct Fleet {
    pub on: bool,
    pub requests: usize,
    pub replaced: bool,
}

fn count_badge(look: Look, count: usize) -> El {
    let t = look.t;
    row()
        .key("settings/nav/fleet/count")
        .role("status")
        .label(format!("{count} waiting"))
        .min_w(18.0)
        .h(18.0)
        .px(5.0)
        .radius(9.0)
        .fill(t.orange)
        .center()
        .child(text(count.to_string()).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.on_orange))
}

/// The nav list under the search field.
pub fn list(
    look: Look,
    settings: &Settings,
    this_mac: &str,
    computers: &[(String, String, bool)],
    projects: &[Project],
    update_ready: bool,
    fleet: Fleet,
) -> El {
    let t = look.t;
    let ink = |active: bool| if active { t.ink } else { t.ink2 };
    let mut list = col().key("settings/nav").role("tablist").label("Settings").focus_group().pb(8.0);
    let mut group = None;
    for section in Section::FIXED.into_iter().take_while(|s| *s != Section::Devices) {
        if section.group().is_some() && section.group() != group {
            list = list.child(heading(look, section.group().unwrap_or_default()));
        }
        group = section.group();
        list = list.child(page_row(look, settings, section, None));
    }
    list = list.child(heading(look, "Computers & devices"));
    if fleet.on {
        let count = (fleet.requests > 0).then(|| count_badge(look, fleet.requests));
        list = list.child(page_row(look, settings, Section::Fleet, count));
    }
    if !fleet.replaced {
        list = list.child(page_row(look, settings, Section::Devices, None));
        let here = settings.section == Section::ThisMac;
        list = list.child(
            nav_row(look, Section::ThisMac.nav_key(), &this_mac_label(this_mac), here, computer_dot(look, ink(here), true), None)
                .on_press(|s: &mut State| s.settings_go(Section::ThisMac, Target::None)),
        );
    }
    for (id, name, connected) in computers {
        let target = Target::Computer(id.clone());
        let active = settings.section == Section::Computer && settings.target == target;
        list = list.child(
            nav_row(look, format!("settings/nav/computer/{id}"), name, active, computer_dot(look, ink(active), *connected), None)
                .on_press(move |s: &mut State| s.settings_go(Section::Computer, target.clone())),
        );
    }
    if !projects.is_empty() {
        list = list.child(heading(look, "Projects"));
    }
    for project in projects {
        let target = Target::Project(project.path.to_string());
        let active = settings.section == Section::Project && settings.target == target;
        list = list.child(
            nav_row(
                look,
                format!("settings/nav/project/{}", project.path),
                &project.name,
                active,
                project_glyph(look, &project.name, 16.0, RADIUS_INLINE),
                None,
            )
            .on_press(move |s: &mut State| s.settings_go(Section::Project, target.clone())),
        );
    }
    list = list.child(el().key("settings/nav/footer").h(1.0).mx(16.0).mt(12.0).mb(4.0).fill(t.line));
    list = list.child(page_row(look, settings, Section::Experimental, None));
    let badge = update_ready.then(|| dot(t.accent, 6.0).mr(4.0).role("status").label("Update available"));
    list.child(page_row(look, settings, Section::About, badge))
}
