//! The toolbar's menus: Sort and Computer (`ChoiceMenu.tsx`, a pill over a menu of ticked choices) and Filters
//! (`FiltersMenu.tsx`, each filter a row showing its value, with its choices in a submenu).

use rune::{El, row, text};
use rune_kit::{MenuEntry, MenuItem};

use crate::app::State;
use crate::data::LOCAL;
use crate::icons;
use crate::logic::prs::list::{CHAT, CHECKS, Choices, DRAFT, Filters, INVOLVEMENT, ListState, REVIEW, Sort, active_filters};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::CONTROL_MD;
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_10, TEXT_13};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Access, Layer, Spot};
use crate::workspace::panel::changes::kit::{ic, ui};

pub const SORT: &str = "pull-requests/sort";
pub const COMPUTER: &str = "pull-requests/computer";
pub const FILTERS: &str = "pull-requests/filters";
const FILTERS_WIDTH: f32 = 256.0;
const SUBMENU_WIDTH: f32 = 224.0;

/// A secondary pill: `ink-3` icon and its label, `hover-2` while its menu is open.
pub fn pill(look: Look, key: &str, icon: &'static rune::Icon, label: El, open: bool) -> El {
    let t = look.t;
    let pill = row()
        .key(key)
        .h(CONTROL_MD)
        .px(12.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_MD / 2.0)
        .fill(if open { t.hover2 } else { t.surface })
        .hover_fill(t.hover)
        .role("button")
        .child(ic(icon, 16.0, t.ink3))
        .child(label);
    with_shadows(pill, shadow_btn(t))
}

fn words(look: Look, label: &str) -> El {
    text(label.to_string()).font(ui(look, TEXT_13, MEDIUM)).color(look.t.ink).nowrap().truncate().max_w(128.0)
}

fn access() -> Access<State> {
    |s| &mut s.surfaces
}

fn choice_menu(
    s: &State,
    look: Look,
    spec: (&'static str, &'static str, &'static rune::Icon, &str, f32),
    choices: Vec<(String, String, Option<&'static str>)>,
    picked: String,
    pick: impl Fn(&mut State, String) + Clone + 'static,
    layer: &mut Layer,
) -> El {
    let (key, label, icon, shown, width) = spec;
    let open = s.surfaces.is_open(key);
    let trigger = pill(look, &format!("{key}-button"), icon, words(look, shown), open).label(label);
    let rows = move |mut m: rune_kit::Menu| {
        for (value, name, trailing) in choices {
            let pick = pick.clone();
            let mut item = MenuItem::new(name).key(format!("{key}/{value}")).checked(value == picked);
            if let Some(trailing) = trailing {
                item = item.shortcut(trailing);
            }
            let changed = value != picked;
            m = m.item(item.on_select(move |s: &mut State| {
                s.surfaces.close();
                if changed {
                    pick(s, value.clone());
                }
            }));
        }
        m.min_width(width)
    };
    menu(look, Spot::of(&s.surfaces, key, label), trigger, rows, access(), layer)
}

/// Sort.
pub fn sort(s: &State, look: Look, layer: &mut Layer) -> El {
    let choices = Sort::ALL.iter().map(|sort| (sort.id().to_string(), sort.label().to_string(), None)).collect();
    let picked = s.pull_requests.prefs.sort.id().to_string();
    choice_menu(
        s,
        look,
        (SORT, "Sort", &icons::ARROW_UP_DOWN, "Sort", 220.0),
        choices,
        picked,
        |s, id| {
            s.pull_requests_set_prefs(|prefs| prefs.sort = Sort::from_id(&id).unwrap_or_default());
        },
        layer,
    )
}

/// The computer picked: `"all"` unless a computer it knows was picked.
pub fn picked_computer(s: &State) -> String {
    let picked = &s.pull_requests.prefs.computer;
    if s.sidebar.data.computers.ids().iter().any(|id| id.as_ref() == picked) { picked.clone() } else { "all".into() }
}

/// Computer: only while this computer drives others.
pub fn computer(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let computers = &s.sidebar.data.computers;
    if computers.computers.is_empty() {
        return None;
    }
    let mut choices = vec![("all".to_string(), "All computers".to_string(), None)];
    for id in computers.ids() {
        let trailing = if id.as_ref() == LOCAL {
            Some("This computer")
        } else if computers.is_offline(&id) {
            Some("Offline")
        } else {
            None
        };
        choices.push((id.to_string(), computers.name_of(&id).to_string(), trailing));
    }
    let picked = picked_computer(s);
    let shown = if picked == "all" { "All".to_string() } else { computers.name_of(&picked).to_string() };
    Some(choice_menu(
        s,
        look,
        (COMPUTER, "Computer", &icons::LAPTOP, &shown, 240.0),
        choices,
        picked,
        |s, id| {
            s.pull_requests_set_prefs(|prefs| prefs.computer = id);
        },
        layer,
    ))
}

/// One filter's row: its choices as `(value, label)`, `None` the default.
struct Entry {
    id: &'static str,
    icon: &'static rune::Icon,
    label: &'static str,
    choices: Vec<(Option<String>, String)>,
    value: Option<String>,
    set: fn(&mut Filters, Option<String>),
}

fn fixed(choices: Choices) -> Vec<(Option<String>, String)> {
    choices.iter().map(|(id, label)| (Some(id.to_string()), label.to_string())).collect()
}

fn fixed_value(choices: Choices, value: Option<String>) -> &'static str {
    crate::logic::prs::list::one_of(choices, value.as_deref())
}

fn entries(s: &State) -> Vec<Option<Entry>> {
    let f = &s.pull_requests.prefs.filters;
    let values = s.pull_requests_filter_values();
    let open = |choices: Vec<(Option<String>, String)>, any: &str| std::iter::once((None, any.to_string())).chain(choices).collect();
    vec![
        Some(Entry {
            id: "state",
            icon: &icons::GIT_PULL_REQUEST,
            label: "State",
            choices: ListState::ALL.iter().map(|state| (Some(state.id().to_string()), state.label().to_string())).collect(),
            value: Some(f.state.id().to_string()),
            set: |f, v| f.state = v.as_deref().and_then(ListState::from_id).unwrap_or_default(),
        }),
        Some(Entry {
            id: "involvement",
            icon: &icons::USER_GROUP,
            label: "Involvement",
            choices: fixed(INVOLVEMENT),
            value: Some(f.involvement.into()),
            set: |f, v| f.involvement = fixed_value(INVOLVEMENT, v),
        }),
        None,
        Some(Entry {
            id: "author",
            icon: &icons::USER,
            label: "Author",
            choices: open(values.authors.iter().map(|a| (Some(a.clone()), a.clone())).collect(), "Anyone"),
            value: f.author.clone(),
            set: |f, v| f.author = v,
        }),
        Some(Entry {
            id: "label",
            icon: &icons::TAG_01,
            label: "Labels",
            choices: open(values.labels.iter().map(|l| (Some(l.clone()), l.clone())).collect(), "Any"),
            value: f.label.clone(),
            set: |f, v| f.label = v,
        }),
        Some(Entry {
            id: "draft",
            icon: &icons::GIT_PULL_REQUEST_DRAFT,
            label: "Draft",
            choices: fixed(DRAFT),
            value: Some(f.draft.into()),
            set: |f, v| f.draft = fixed_value(DRAFT, v),
        }),
        Some(Entry {
            id: "review",
            icon: &icons::VIEW,
            label: "Review",
            choices: fixed(REVIEW),
            value: Some(f.review.into()),
            set: |f, v| f.review = fixed_value(REVIEW, v),
        }),
        Some(Entry {
            id: "checks",
            icon: &icons::CHECKMARK_CIRCLE_02,
            label: "Checks",
            choices: fixed(CHECKS),
            value: Some(f.checks.into()),
            set: |f, v| f.checks = fixed_value(CHECKS, v),
        }),
        Some(Entry {
            id: "chat",
            icon: &icons::BUBBLE_CHAT,
            label: "Chat",
            choices: fixed(CHAT),
            value: Some(f.chat.into()),
            set: |f, v| f.chat = fixed_value(CHAT, v),
        }),
        None,
        Some(Entry {
            id: "project",
            icon: &icons::FOLDER_01,
            label: "Project",
            choices: open(values.projects.iter().map(|(path, name)| (Some(path.clone()), name.clone())).collect(), "All Projects"),
            value: f.project.clone(),
            set: |f, v| f.project = v,
        }),
    ]
}

/// Filters, with the count of filters away from their default.
pub fn filters(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let open = s.surfaces.is_open(FILTERS);
    let count = active_filters(&s.pull_requests.prefs.filters);
    let label = row().gap(6.0).center_y().child(words(look, "Filters")).children((count > 0).then(|| {
        row()
            .key("pull-requests/filters-count")
            .h(16.0)
            .min_w(16.0)
            .px(4.0)
            .center()
            .radius(8.0)
            .fill(t.ink)
            .child(text(count.to_string()).font(ui(look, TEXT_10, SEMIBOLD)).color(t.on_ink))
    }));
    let trigger = pill(look, "pull-requests/filters-button", &icons::FILTER, label, open).label(if count > 0 {
        format!("Filters, {count} on")
    } else {
        "Filters".into()
    });
    let sub = s.pull_requests.filter_open;
    let rows = move |mut m: rune_kit::Menu| {
        for entry in entries(s) {
            let Some(entry) = entry else {
                m = m.separator();
                continue;
            };
            let shown = entry.choices.iter().find(|(value, _)| *value == entry.value).map(|(_, label)| label.clone()).unwrap_or_default();
            let id = entry.id;
            let set = entry.set;
            let choices: Vec<MenuEntry> = entry
                .choices
                .iter()
                .map(|(value, label)| {
                    let value = value.clone();
                    MenuEntry::item(
                        MenuItem::new(label.clone()).key(format!("{FILTERS}/{id}/{label}")).checked(value == entry.value).on_select(
                            move |s: &mut State| {
                                s.surfaces.close();
                                s.pull_requests.filter_open = None;
                                let value = value.clone();
                                s.pull_requests_set_prefs(|prefs| set(&mut prefs.filters, value));
                            },
                        ),
                    )
                })
                .collect();
            let item = MenuItem::new(entry.label)
                .key(format!("{FILTERS}/{id}"))
                .icon(entry.icon)
                .shortcut(shown)
                .submenu(choices, sub == Some(id))
                .submenu_min_width(SUBMENU_WIDTH)
                .on_submenu(move |s: &mut State, on| {
                    s.pull_requests.filter_open = if on { Some(id) } else { s.pull_requests.filter_open.filter(|at| *at != id) };
                });
            m = m.item(item);
        }
        m.min_width(FILTERS_WIDTH)
    };
    menu(look, Spot::of(&s.surfaces, FILTERS, "Filters"), trigger, rows, access(), layer)
}
