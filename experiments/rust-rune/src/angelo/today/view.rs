//! The Today view: a header with the date and a Project filter over two columns, Needs you and Your queue on the
//! left, Angelo is on it and Done today on the right, each a card of rows or "Nothing here".

use rune::{El, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::Stage;
use super::logic::{Action, Done, Item, NOTHING_HERE, Sections, Source};
use crate::angelo::thread::safe_url;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::project_list::project_initial;
use crate::logic::usage::time::{DAY, MINUTE, Zone, civil_from_days};
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Access, Layer, Spot};

const FILTER: &str = "angelo/today/project";
const GRID_GAP: f32 = 20.0;
const ROW_MIN: f32 = 48.0;
const DONE_ROW: f32 = 36.0;

const WEEKDAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// `longDate`: "Tuesday, 15 December".
pub fn long_date(now: i64, zone: &dyn Zone) -> String {
    let day = (now + i64::from(zone.offset_minutes(now)) * MINUTE).div_euclid(DAY);
    let (_, month, date) = civil_from_days(day);
    format!("{}, {date} {}", WEEKDAYS[(day + 4).rem_euclid(7) as usize], MONTHS[(month - 1) as usize])
}

fn section(look: Look, key: &str, title: &str, count: usize, dot: bool, rows: Vec<El>) -> El {
    let t = look.t;
    let mut header = row().h(28.0).px(8.0).gap(6.0).center_y();
    if dot {
        header = header.child(el().size(8.0, 8.0).radius(4.0).fill(t.orange));
    }
    header = header
        .child(text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
        .child(text(count.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
    let mut body = col().w_full().padding(4.0).radius(RADIUS_CARD).fill(t.surface);
    if count == 0 {
        body = body.child(text(NOTHING_HERE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).px(8.0).pt(4.0).pb(8.0));
    }
    body = body.children(rows);
    col()
        .key(format!("angelo/today/{key}"))
        .role("region")
        .label(title)
        .w_full()
        .mb(20.0)
        .child(header)
        .child(with_shadows(body, shadow_card(t)))
}

fn lead(s: &State, look: Look, project: Option<&str>, source: Option<Source>, idle: bool) -> El {
    let t = look.t;
    if let Some(path) = project {
        let name = s.angelo_project_name(Some(path));
        let tile = s
            .sidebar
            .data
            .scopes
            .iter()
            .find(|scope| &*scope.project.path == path)
            .and_then(|scope| scope.project.tile)
            .and_then(|tile| rune::color::hex(&tile.to_hex()));
        return crate::ui::project_tile(look, &project_initial(&name), tile, 20.0);
    }
    let icon = match source {
        Some(Source::Linear) => &icons::TICKET_01,
        _ if idle => &icons::TIME_SCHEDULE,
        _ => &icons::GIT_PULL_REQUEST,
    };
    el().size(20.0, 20.0).center().child(icons::glyph(icon, IconSize::S16, t.ink3))
}

fn open_item(task_id: Option<String>, url: Option<String>) -> impl Fn(&mut State, &mut Tx) + 'static {
    move |s, tx| {
        if let Some(id) = &task_id {
            s.today_open_task(id);
        } else if let Some(url) = url.as_deref().and_then(safe_url) {
            drop(tx.open_url(&url));
        }
    }
}

fn action_button(s: &State, look: Look, key: &str, action: &Action, primary: bool) -> El {
    let stage = s.angelo.today.stage(&action.key());
    let label = match (stage, action) {
        (Some(Stage::Confirm), _) => "Confirm merge",
        (Some(Stage::Busy), Action::Allow { .. }) => "Allowing…",
        (Some(Stage::Busy), Action::Merge { .. }) => "Merging…",
        (Some(Stage::Busy), Action::Start { .. }) => "Starting…",
        (Some(Stage::Busy), Action::Give { .. }) => "Sending…",
        (Some(Stage::Done), Action::Allow { .. }) => "Allowed",
        (Some(Stage::Done), Action::Merge { .. }) => "Merged",
        _ => action.label(),
    };
    let action = action.clone();
    Button::new(format!("{key}/action"), label)
        .variant(if primary || stage == Some(Stage::Confirm) { Variant::Primary } else { Variant::Secondary })
        .size(Size::Xs)
        .disabled(matches!(stage, Some(Stage::Busy | Stage::Done)))
        .on_press(move |s: &mut State, tx: &mut Tx| s.today_act(&action, tx))
        .build(look)
}

fn item_row(s: &State, look: Look, item: &Item, primary: bool) -> El {
    let t = look.t;
    let key = format!("angelo/today/row/{}", item.key);
    let wrap = matches!(item.action, Some(Action::Allow { .. }));
    let title = text(item.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink);
    let mut meta =
        row().gap(0.0).min_w(0.0).child(text(item.meta.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().shrink());
    if let Some(tag) = item.tag {
        meta = meta.child(text(format!(" · {tag}")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).nowrap());
    }
    let words = col().grow(1.0).min_w(0.0).child(if wrap { title } else { title.truncate() }).child(meta);
    let end = match (&item.action, item.idle) {
        (Some(action), _) => action_button(s, look, &key, action, primary),
        (None, true) => icons::glyph(&icons::TIME_SCHEDULE, IconSize::S14, t.ink3),
        (None, false) => crate::ui::spinner(t, 14.0),
    };
    let line = row()
        .key(key.clone())
        .w_full()
        .min_h(ROW_MIN)
        .px(8.0)
        .py(6.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .child(lead(s, look, item.project.as_deref(), item.source, item.idle))
        .child(words)
        .child(end);
    if item.openable() {
        line.role("button")
            .label(item.title.clone())
            .focusable(true)
            .hover(t.hover)
            .on_press_tx(open_item(item.task_id.clone(), item.url.clone()))
    } else {
        line.hover(t.hover)
    }
}

fn done_row(look: Look, item: &Done) -> El {
    let t = look.t;
    let line = row()
        .key(format!("angelo/today/row/{}", item.key))
        .w_full()
        .h(DONE_ROW)
        .px(8.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .child(el().size(20.0, 20.0).center().child(icons::glyph(&icons::TICK_02, IconSize::S14, t.green_ink)))
        .child(text(item.title.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).truncate().grow(1.0).min_w(0.0))
        .hover(t.hover);
    if item.task_id.is_some() || item.url.is_some() {
        line.role("button").label(item.title.clone()).focusable(true).on_press_tx(open_item(item.task_id.clone(), item.url.clone()))
    } else {
        line
    }
}

fn filter(s: &State, look: Look, sections: &Sections, layer: &mut Layer) -> El {
    let chosen = s.angelo.today.project.as_deref();
    let paths: Vec<&str> = [&sections.needs, &sections.queue, &sections.working]
        .into_iter()
        .flatten()
        .filter_map(|item| item.project.as_deref())
        .chain(sections.done.iter().filter_map(|item| item.project.as_deref()))
        .collect();
    let mut options: Vec<(Option<String>, String)> = vec![(None, "All Projects".into())];
    options.extend(
        s.angelo
            .projects
            .iter()
            .filter(|(path, _)| Some(path.as_str()) == chosen || paths.contains(&path.as_str()))
            .map(|(path, name)| (Some(path.clone()), name.clone())),
    );
    let picked = options.iter().position(|(path, _)| path.is_some() && path.as_deref() == chosen).unwrap_or(0);
    let open = s.surfaces.is_open(FILTER);
    let chip = Chip::new(format!("{FILTER}-value"), options[picked].1.clone()).kind(ChipKind::Field).menu(open);
    let access: Access<State> = |s| &mut s.surfaces;
    let rows = move |mut m: Menu| {
        for (i, (path, name)) in options.into_iter().enumerate() {
            m = m.item(MenuItem::new(name).key(format!("{FILTER}/{i}")).checked(i == picked).on_select_tx(
                move |s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    s.today_set_project(path.clone());
                },
            ));
        }
        m.min_width(240.0)
    };
    menu(look, Spot::of(&s.surfaces, FILTER, "Project"), chip.build(look), rows, access, layer)
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let sections = s.today_sections();
    let now = s.angelo.now();
    let rows = |items: &[Item], first: bool| -> Vec<El> {
        items.iter().enumerate().map(|(i, item)| item_row(s, look, item, first && i == 0)).collect()
    };
    let header = row()
        .key("angelo/today/header")
        .h(40.0)
        .px(24.0)
        .gap(8.0)
        .center_y()
        .child(
            row()
                .grow(1.0)
                .min_w(0.0)
                .gap(8.0)
                .center_y()
                .child(text("Today").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
                .child(
                    text(long_date(now, &s.angelo.today.zone)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().shrink(),
                ),
        )
        .child(filter(s, look, &sections, layer));
    let left = col()
        .grow(1.35)
        .w(0.0)
        .min_w(0.0)
        .child(section(look, "needs", "Needs you", sections.needs.len(), !sections.needs.is_empty(), rows(&sections.needs, true)))
        .child(section(look, "queue", "Your queue", sections.queue.len(), false, rows(&sections.queue, false)));
    let right = col()
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .child(section(look, "working", "Angelo is on it", sections.working.len(), false, rows(&sections.working, false)))
        .child(section(
            look,
            "done",
            "Done today",
            sections.done.len(),
            false,
            sections.done.iter().map(|item| done_row(look, item)).collect(),
        ));
    let grid = row().key("angelo/today/grid").w_full().gap(GRID_GAP).px(24.0).pt(8.0).pb(16.0).child(left).child(right);
    col()
        .key("angelo/today")
        .role("region")
        .label("Today")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .child(header)
        .child(crate::ui::scroll::scroll_area(look, "angelo/today/scroll", grid, 0.0).grow(1.0).min_h(0.0))
}
