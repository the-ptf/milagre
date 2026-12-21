//! The Today view: a header with the date and a Project filter over two columns, Needs you and Your queue on the
//! left, Angelo is on it and Done today on the right, each a card of rows or "Nothing here".

use rune::{El, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::Stage;
use super::logic::{self, Action, Done, Item, Sections, Source};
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
const LIST_MAX: f32 = 360.0;

const WEEKDAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// `longDate`: "Tuesday, 15 December".
pub fn long_date(now: i64, zone: &dyn Zone) -> String {
    let day = (now + i64::from(zone.offset_minutes(now)) * MINUTE).div_euclid(DAY);
    let (_, month, date) = civil_from_days(day);
    format!("{}, {date} {}", WEEKDAYS[(day + 4).rem_euclid(7) as usize], MONTHS[(month - 1) as usize])
}

pub struct Block<'a> {
    pub key: &'a str,
    pub title: &'a str,
    pub dot: bool,
    pub loading: bool,
    pub unavailable: bool,
    pub empty: &'a str,
    pub icon: &'static rune::Icon,
}

fn skeleton(look: Look) -> El {
    let t = look.t;
    let mut list = col().w_full().padding(4.0).a11y_hidden();
    for width in [150.0_f32, 200.0, 120.0] {
        list = list.child(
            row().h(ROW_MIN).px(8.0).gap(12.0).center_y().child(el().size(20.0, 20.0).radius(RADIUS_CONTROL).fill(t.hover2)).child(
                col()
                    .gap(6.0)
                    .child(el().h(8.0).w(width).radius(4.0).fill(t.hover2))
                    .child(el().h(8.0).w(width / 2.0).radius(4.0).fill(t.hover2)),
            ),
        );
    }
    list
}

fn section(look: Look, block: Block, count: usize, rows: Vec<El>) -> El {
    let t = look.t;
    let Block { key, title, dot, loading, unavailable, empty, icon } = block;
    let small = look.ui(weight(TEXT_12, REGULAR));
    let mut header = row().h(28.0).px(8.0).gap(6.0).center_y();
    if dot {
        header = header.child(el().size(8.0, 8.0).radius(4.0).fill(t.orange));
    }
    header = header.child(text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2));
    if !unavailable && count > 0 {
        header = header.child(text(count.to_string()).font(small.features("'tnum' 1")).color(t.ink3));
    }
    if unavailable && !loading && count > 0 {
        header = header.child(text("Some items unavailable").font(small).color(t.ink3));
    }
    if loading {
        header =
            header.child(text(if count > 0 { "Refreshing\u{2026}" } else { "Loading\u{2026}" }).font(small).color(t.ink3).role("status"));
    }
    let message = if unavailable { logic::UNAVAILABLE } else { empty };
    let body = if count > 0 {
        let list = col().w_full().padding(4.0).children(rows);
        if count as f32 * ROW_MIN > LIST_MAX {
            crate::ui::scroll::scroll_area(look, &format!("angelo/today/{key}/scroll"), list, 0.0).h(LIST_MAX)
        } else {
            list
        }
    } else if loading {
        skeleton(look)
    } else {
        row()
            .key(format!("angelo/today/{key}/empty"))
            .min_h(ROW_MIN)
            .px(12.0)
            .gap(12.0)
            .center_y()
            .child(el().size(20.0, 20.0).center().child(icons::glyph(
                if unavailable { &icons::ALERT_CIRCLE } else { icon },
                IconSize::S16,
                if key == "needs" && !unavailable { t.green } else { t.ink3 },
            )))
            .child(text(message).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3))
    };
    let card = if count > 0 || loading { with_shadows(body.radius(RADIUS_CARD).fill(t.surface), shadow_card(t)) } else { body };
    col().key(format!("angelo/today/{key}")).role("region").label(title).w_full().min_w(0.0).mb(20.0).child(header).child(card)
}

fn clear_day(look: Look, color: &str) -> El {
    let t = look.t;
    col()
        .key("angelo/today/clear")
        .w_full()
        .items_center()
        .pt(120.0)
        .gap(16.0)
        .child(crate::settings::angelo::look::mascot(look, 72.0, color))
        .child(
            col()
                .items_center()
                .gap(4.0)
                .child(text(logic::CLEAR_TITLE).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink))
                .child(text(logic::CLEAR_DETAIL).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3)),
        )
}

fn bars(look: Look, bars: &[logic::Bar]) -> El {
    let t = look.t;
    let mut line = row().key("angelo/today/activity").w_full().px(8.0).gap(36.0).mb(16.0);
    for (i, bar) in bars.iter().enumerate() {
        let count = bar.count.map_or_else(|| "Unavailable".to_string(), |count| count.to_string());
        line = line.child(
            col()
                .key(format!("angelo/today/activity/{i}"))
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .gap(6.0)
                .child(
                    row()
                        .justify_between()
                        .gap(8.0)
                        .child(text(bar.label).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).truncate().shrink())
                        .child(text(count).font(look.ui(weight(TEXT_13, SEMIBOLD)).features("'tnum' 1")).color(t.ink)),
                )
                .child(
                    row()
                        .h(4.0)
                        .w_full()
                        .radius(2.0)
                        .fill(t.hover2)
                        .child(
                            el().h(4.0)
                                .grow(bar.percent.clamp(0.0, 100.0) + 0.001)
                                .w(0.0)
                                .min_w(if bar.count.unwrap_or(0) > 0 { 2.0 } else { 0.0 })
                                .radius(2.0)
                                .fill(if i == 0 { t.green } else { t.accent }),
                        )
                        .child(el().h(4.0).grow(100.0 - bar.percent.clamp(0.0, 100.0)).w(0.0)),
                ),
        );
    }
    line
}

fn lead(s: &State, look: Look, project: Option<&str>, named: Option<&str>, source: Option<Source>, idle: bool) -> El {
    let t = look.t;
    if let Some(path) = project {
        let name = named.map(str::to_string).unwrap_or_else(|| s.angelo_project_name(Some(path)));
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

fn open_item(task_id: Option<String>, url: Option<String>, is_pr: bool) -> impl Fn(&mut State, &mut Tx) + 'static {
    move |s, tx| s.today_open(task_id.as_deref(), url.as_deref(), is_pr, tx)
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
    let name = item
        .project_name
        .clone()
        .or_else(|| item.project.as_deref().map(|path| s.angelo_project_name(Some(path))).filter(|name| !name.is_empty()))
        .unwrap_or_else(|| if item.idle { "Angelo".into() } else { "No Project".into() });
    let small = look.ui(weight(TEXT_12, REGULAR));
    let mut meta = row()
        .gap(0.0)
        .min_w(0.0)
        .child(text(name).font(small).color(t.ink2).nowrap())
        .child(text(format!(" \u{b7} {}", item.meta)).font(small).color(t.ink3).truncate().shrink());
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
        .child(lead(s, look, item.project.as_deref(), item.project_name.as_deref(), item.source, item.idle))
        .child(words)
        .child(end);
    if item.openable() {
        line.role("button").label(item.title.clone()).focusable(true).hover(t.hover).on_press_tx(open_item(
            item.task_id.clone(),
            item.url.clone(),
            item.is_pr,
        ))
    } else {
        line.hover(t.hover)
    }
}

fn done_row(s: &State, look: Look, item: &Done) -> El {
    let t = look.t;
    let name = item
        .project_name
        .clone()
        .or_else(|| item.project.as_deref().map(|path| s.angelo_project_name(Some(path))).filter(|name| !name.is_empty()))
        .unwrap_or_else(|| "No Project".into());
    let line = row()
        .key(format!("angelo/today/row/{}", item.key))
        .w_full()
        .min_h(ROW_MIN)
        .px(8.0)
        .py(6.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .child(lead(s, look, item.project.as_deref(), item.project_name.as_deref(), None, false))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(item.title.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).truncate())
                .child(text(name).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
        )
        .child(icons::glyph(&icons::TICK_02, IconSize::S14, t.green_ink));
    if item.task_id.is_some() || item.url.is_some() {
        line.role("button").label(item.title.clone()).focusable(true).on_press_tx(open_item(
            item.task_id.clone(),
            item.url.clone(),
            item.is_pr,
        ))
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
    let loading = s.today_loading();
    let unavailable = s.today_unavailable();
    let block = |key, title, dot, loading, unavailable, empty, icon| Block { key, title, dot, loading, unavailable, empty, icon };
    let left = col()
        .grow(1.35)
        .w(0.0)
        .min_w(0.0)
        .child(section(
            look,
            block(
                "needs",
                "Needs you",
                !sections.needs.is_empty(),
                loading.needs,
                unavailable.needs,
                logic::EMPTY_NEEDS,
                &icons::CHECKMARK_CIRCLE_02,
            ),
            sections.needs.len(),
            rows(&sections.needs, true),
        ))
        .child(section(
            look,
            block("queue", "Your queue", false, loading.queue, unavailable.queue, logic::EMPTY_QUEUE, &icons::LAYERS_01),
            sections.queue.len(),
            rows(&sections.queue, false),
        ));
    let right = col()
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .child(section(
            look,
            block("working", "Angelo is on it", false, loading.working, unavailable.working, logic::EMPTY_WORKING, &icons::CLOCK_01),
            sections.working.len(),
            rows(&sections.working, false),
        ))
        .child(section(
            look,
            block("done", "Done today", false, loading.done, unavailable.done, logic::EMPTY_DONE, &icons::FLAG_01),
            sections.done.len(),
            sections.done.iter().map(|item| done_row(s, look, item)).collect(),
        ));
    let body = if logic::is_clear(&sections, loading, unavailable) {
        clear_day(look, &s.angelo.snapshot.color)
    } else {
        row().key("angelo/today/grid").w_full().gap(GRID_GAP).child(left).child(right)
    };
    let page = col().w_full().px(24.0).pt(8.0).pb(16.0).child(bars(look, &s.today_activity(&sections))).child(body);
    col()
        .key("angelo/today")
        .role("region")
        .label("Today")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .child(header)
        .child(crate::ui::scroll::scroll_area(look, "angelo/today/scroll", page, 0.0).grow(1.0).min_h(0.0))
}
