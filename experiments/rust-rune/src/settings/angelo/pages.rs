//! The pages under Angelo's settings (`OrchestratorSettings.tsx`'s `PAGE_GROUPS`): its main page lists them as
//! navigation rows in three groups with their status, and each opens as its own page under "Angelo". The two pages
//! main added with the ideas and Chat suggestions are here too (`OrchestratorIdeasSettings.tsx`).

use rune::{El, col, row, text};
use serde_json::json;

use super::model::{Model, notes_count, save};
use super::roles;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::rows::{Opt, check, check_when, group, select_opts, setting};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// `IDEAS_PER_DAY`.
pub const IDEAS_PER_DAY: [u64; 5] = [3, 5, 10, 20, 30];
pub const IDEAS_FOOTER: &str = "Angelo never changes code, opens a pull request or messages anyone from an idea until you say Do it.";
pub const SCOUT_HINT: &str = "At 9:00 Angelo reads failing checks, stuck pull requests and issues assigned to you, and suggests up to 3 things. Change the time in Angelo's Routines.";
pub const FOLLOW_UPS_HINT: &str =
    "When a task finishes, Angelo looks once for related work: the same bug elsewhere, a missing test. It only reads until you say Do it.";
pub const VOICE_HINT: &str = "Once nothing else is waiting on you, Angelo asks \u{201c}Want me to\u{2026}?\u{201d} and a yes does it.";
pub const SEPARATE_WORK_HINT: &str =
    "When an agent finds work outside its Chat, Angelo offers to take it as a separate task. You approve each suggestion.";

/// A page under Angelo's settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Page {
    Starting,
    Stepping,
    Babysitting,
    Ideas,
    Routing,
    Autopilot,
    Roles,
    Projects,
    Memory,
    Computers,
    Voice,
    Sidebar,
    Look,
}

/// The rows of the main page, in main's three groups.
pub const GROUPS: [&[Page]; 3] = [
    &[Page::Starting, Page::Stepping, Page::Babysitting, Page::Ideas, Page::Routing, Page::Autopilot, Page::Roles],
    &[Page::Projects, Page::Memory, Page::Computers],
    &[Page::Voice, Page::Sidebar, Page::Look],
];

impl Page {
    pub fn title(self) -> &'static str {
        match self {
            Page::Starting => "Starting tasks",
            Page::Stepping => "Stepping into Chats",
            Page::Babysitting => "Babysitting",
            Page::Ideas => "Ideas",
            Page::Routing => "Routing",
            Page::Autopilot => "Autopilot",
            Page::Roles => "Roles and models",
            Page::Projects => "Projects",
            Page::Memory => "Memory",
            Page::Computers => "Computers",
            Page::Voice => "Voice calls",
            Page::Sidebar => "Sidebar and notifications",
            Page::Look => "Look and shortcut",
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Page::Starting => "starting-tasks",
            Page::Stepping => "stepping-into-chats",
            Page::Babysitting => "babysitting",
            Page::Ideas => "ideas",
            Page::Routing => "routing",
            Page::Autopilot => "autopilot",
            Page::Roles => "roles",
            Page::Projects => "projects",
            Page::Memory => "memory",
            Page::Computers => "computers",
            Page::Voice => "voice-calls",
            Page::Sidebar => "sidebar",
            Page::Look => "look",
        }
    }

    /// Stays usable while Angelo is off.
    pub fn while_off(self) -> bool {
        self == Page::Memory
    }

    fn hidden(self, angelo: &Model) -> bool {
        self == Page::Computers && angelo.computers.as_ref().is_none_or(Vec::is_empty)
    }

    /// The row's status on the main page.
    pub fn status(self, s: &State) -> Option<String> {
        let angelo = &s.settings.pages.angelo;
        let on_off = |on: bool| Some(if on { "On" } else { "Off" }.to_string());
        match self {
            Page::Starting => Some(if angelo.flag("autoStart") { "On their own" } else { "Wait for you" }.into()),
            Page::Stepping => on_off(angelo.flag("suggestSeparateWorkInChats") || angelo.flag("babysitSidebarChats")),
            Page::Babysitting => on_off(angelo.flag("babysitTasks")),
            Page::Ideas => on_off(angelo.flag("ideasFollowUps") || angelo.flag("ideasScout")),
            Page::Routing => {
                let (_, model) = angelo.route("router");
                Some(roles::model_name(&roles::models(s), &model))
            }
            Page::Autopilot => {
                super::model::AUTOPILOT.iter().find(|(id, _)| *id == angelo.str("autopilot")).map(|(_, name)| (*name).to_string())
            }
            Page::Roles => {
                let on = angelo.roles().iter().filter(|role| !role["provider"].is_null() && !role["model"].is_null()).count();
                Some(format!("{on} on"))
            }
            Page::Projects => angelo.projects.as_ref().filter(|list| !list.is_empty()).map(|list| list.len().to_string()),
            Page::Memory => Some(notes_count(angelo.memory.notes.len())),
            Page::Computers => on_off(angelo.flag("useOtherComputers")),
            Page::Voice => super::model::CALL_LANGUAGES
                .iter()
                .find(|(code, _)| *code == angelo.str("callLanguage"))
                .map(|(_, label)| (*label).to_string()),
            Page::Sidebar | Page::Look => None,
        }
    }
}

/// `SettingsNavRow`: a title, its status and a chevron, opening `page`.
fn nav_row(look: Look, s: &State, page: Page) -> El {
    let t = look.t;
    let mut value = row().gap(4.0).center_y().shrink();
    if let Some(status) = page.status(s) {
        value = value.child(text(status).regular13(look).color(t.ink2).nowrap());
    }
    row()
        .key(format!("settings/angelo-page/{}", page.key()))
        .role("button")
        .label(page.title())
        .focusable(true)
        .min_h(48.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(24.0)
        .center_y()
        .justify_between()
        .hover(t.hover)
        .no_window_drag()
        .child(text(page.title()).medium13(look))
        .child(value.child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3)))
        .on_press(move |s: &mut State| {
            s.settings.pages.angelo.page = Some(page);
            if page == Page::Stepping {
                s.babysit_read();
            }
        })
}

/// The navigation groups under the header.
pub fn main_groups(look: Look, s: &State) -> Vec<El> {
    let angelo = &s.settings.pages.angelo;
    GROUPS
        .iter()
        .map(|pages| {
            let rows = pages.iter().filter(|page| !page.hidden(angelo)).map(|page| nav_row(look, s, *page)).collect();
            group(look, s, None, None, rows)
        })
        .collect()
}

fn hours() -> Vec<Opt> {
    (0..24).map(|hour| Opt::new(format!("{hour}:00"))).collect()
}

fn quiet(angelo: &Model) -> Option<(u64, u64)> {
    let quiet = angelo.settings.get("ideasQuiet")?;
    Some((quiet["from"].as_u64()?, quiet["to"].as_u64()?))
}

fn quiet_hours(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let current = quiet(angelo);
    let mut from_options = vec![Opt::new("Off")];
    from_options.extend(hours());
    let from_selected = current.map_or(0, |(from, _)| from as usize + 1);
    let from = select_opts(
        look,
        s,
        "settings/angelo-quiet-from",
        "Quiet hours from",
        from_options,
        from_selected,
        100.0,
        layer,
        move |s, i, _| {
            if i == 0 {
                return save(s, json!({ "ideasQuiet": null }));
            }
            let from = (i - 1) as u64;
            let to = match quiet(&s.settings.pages.angelo) {
                Some((_, to)) if to != from => to,
                _ => (from + 1) % 24,
            };
            save(s, json!({ "ideasQuiet": { "from": from, "to": to } }));
        },
    );
    let mut controls = row().gap(8.0).center_y().child(from);
    if let Some((from, to)) = current {
        let others: Vec<u64> = (0..24).filter(|hour| *hour != from).collect();
        let to_options = others.iter().map(|hour| Opt::new(format!("{hour}:00"))).collect();
        let to_selected = others.iter().position(|hour| *hour == to).unwrap_or(0);
        controls = controls.child(text("to").regular13(look).color(look.t.ink2)).child(select_opts(
            look,
            s,
            "settings/angelo-quiet-to",
            "Quiet hours to",
            to_options,
            to_selected,
            100.0,
            layer,
            move |s, i, _| save(s, json!({ "ideasQuiet": { "from": from, "to": others[i] } })),
        ));
    }
    setting(look, s, "Quiet hours", Some("Ideas wait until then, and nothing notifies you."), controls)
}

/// `OrchestratorIdeasSettings`: what Angelo may suggest unasked.
pub fn ideas(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let per_day = angelo.number("ideasPerDay").round() as u64;
    let per_day_selected = IDEAS_PER_DAY.iter().position(|count| *count == per_day).unwrap_or(2);
    let options = IDEAS_PER_DAY.iter().map(|count| Opt::new(count.to_string())).collect();
    let at_most = row()
        .gap(8.0)
        .center_y()
        .child(select_opts(look, s, "settings/angelo-ideas-per-day", "Ideas a day", options, per_day_selected, 80.0, layer, |s, i, _| {
            save(s, json!({ "ideasPerDay": IDEAS_PER_DAY[i] }))
        }))
        .child(text("a day").regular13(look).color(look.t.ink2));
    group(
        look,
        s,
        None,
        Some(IDEAS_FOOTER),
        vec![
            check(look, s, "Suggest follow-ups after my tasks", Some(FOLLOW_UPS_HINT), angelo.flag("ideasFollowUps"), |s, on| {
                save(s, json!({ "ideasFollowUps": on }))
            }),
            check(look, s, "Scout my Projects every morning", Some(SCOUT_HINT), angelo.flag("ideasScout"), |s, on| {
                save(s, json!({ "ideasScout": on }))
            }),
            setting(look, s, "At most", Some("A noise guard. Past it, ideas wait for tomorrow."), at_most),
            quiet_hours(look, s, layer),
            check(
                look,
                s,
                "Notify me about ideas",
                Some("On this computer and your phone, like a task that needs you"),
                angelo.flag("ideasNotify"),
                |s, on| save(s, json!({ "ideasNotify": on })),
            ),
            check(look, s, "Bring them up on calls and in Glasses mode", Some(VOICE_HINT), angelo.flag("ideasVoice"), |s, on| {
                save(s, json!({ "ideasVoice": on }))
            }),
        ],
    )
}

/// `SteppingIntoChatsSettings`: Angelo's offers of separate work in Chats.
pub fn stepping(look: Look, s: &State, layer: &mut Layer) -> El {
    let angelo = &s.settings.pages.angelo;
    let on = angelo.flag("suggestSeparateWorkInChats");
    let scopes = [("personal", "Chats I work in"), ("all", "Every Chat")];
    let selected = usize::from(angelo.str("suggestionScope") == "all");
    let scope = if on {
        select_opts(
            look,
            s,
            "settings/angelo-suggestion-scope",
            "Which Chats",
            scopes.iter().map(|(_, label)| Opt::new(*label)).collect(),
            selected,
            180.0,
            layer,
            move |s, i, _| save(s, json!({ "suggestionScope": scopes[i].0 })),
        )
    } else {
        row()
            .key("settings/angelo-suggestion-scope-value")
            .label(format!("Which Chats: {}", scopes[selected].1))
            .disabled(true)
            .child(text(scopes[selected].1).regular13(look))
    };
    group(
        look,
        s,
        None,
        None,
        vec![
            check_when(look, s, "Suggest separate work in Chats", Some(SEPARATE_WORK_HINT), on, true, |s, on| {
                save(s, json!({ "suggestSeparateWorkInChats": on }))
            }),
            setting(look, s, "Which Chats", None, scope),
            super::babysit::sidebar_check(look, s),
            super::babysit::take_over(look, s, layer),
        ],
    )
}

/// The page for `page`, under "Angelo".
pub fn body(look: Look, s: &State, page: Page, layer: &mut Layer) -> El {
    match page {
        Page::Starting => super::starting(look, s, layer),
        Page::Stepping => stepping(look, s, layer),
        Page::Babysitting => super::babysit::group_el(look, s),
        Page::Ideas => ideas(look, s, layer),
        Page::Routing => super::routing(look, s, layer),
        Page::Autopilot => super::autopilot(look, s, layer),
        Page::Roles => super::roles::group_el(look, s, layer),
        Page::Projects => super::projects::group_el(look, s),
        Page::Memory => super::memory::page(look, s),
        Page::Computers => super::computers(look, s, layer).unwrap_or_else(col),
        Page::Voice => super::look::voice_group(look, s, layer),
        Page::Sidebar => super::sidebar(look, s),
        Page::Look => super::look::look_group(look, s),
    }
    .key(format!("settings/angelo-body/{}", page.key()))
}
