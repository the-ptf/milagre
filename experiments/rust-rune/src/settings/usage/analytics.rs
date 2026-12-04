//! The Analytics tab (`token-usage/TokenUsagePage.tsx`): the total, the 90-day calendar, where it went, models and
//! the token mix, with the loading, refreshing, pricing, empty and error lines.

use std::rc::Rc;

use rune::{Color, Drag, El, Phase, Tx, col, el, row, text};

use super::report::{
    CATEGORIES, Metric, PROVIDERS, Project, Report, Totals, calendar_levels, calendar_summary, calendar_weeks, chat_meta, covered_days,
    day_label, format_metric, format_share, format_tokens, format_usd, period_label, split_value,
};
use crate::app::State;
use crate::data::ChatId;
use crate::icons::{self, IconSize};
use crate::logic::usage::time::{DAY, HOUR, MINUTE, parse_iso_ms};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, TEXT_22, weight};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

const FIRST_CHATS: usize = 5;
const WEEKDAYS: [&str; 7] = ["Mon", "", "Wed", "", "Fri", "", ""];
pub const HINT: &str = "Click a day, or drag across days, to see only them.";

fn card(look: Look) -> El {
    col().w_full().radius(RADIUS_CARD).border(1.0, look.t.line).fill(look.t.surface)
}

fn wide_card(look: Look) -> El {
    row().w_full().flex_wrap().radius(RADIUS_CARD).border(1.0, look.t.line).fill(look.t.surface)
}

fn provider_color(look: Look, provider: &str) -> Color {
    PROVIDERS.iter().find(|(p, _)| *p == provider).and_then(|(_, rgb)| rune::color::hex(&format!("#{rgb:06x}"))).unwrap_or(look.t.ink3)
}

fn shades(look: Look) -> [Color; 6] {
    let t = look.t;
    [
        t.hover2,
        t.surface.mix(t.accent, 0.2),
        t.surface.mix(t.accent, 0.38),
        t.surface.mix(t.accent, 0.56),
        t.surface.mix(t.accent, 0.76),
        t.accent,
    ]
}

fn small(look: Look, words: impl Into<String>, color: Color) -> El {
    text(words.into()).font(look.ui(weight(TEXT_12, REGULAR))).color(color)
}

fn split_bar(look: Look, values: &[(String, f64)], whole: f64, height: f32) -> El {
    let shown: Vec<&(String, f64)> = values.iter().filter(|(_, v)| *v > 0.0).collect();
    let used: f64 = shown.iter().map(|(_, v)| v).sum();
    let mut bar = row().w_full().h(height).gap(2.0).a11y_hidden();
    for (provider, value) in shown {
        bar = bar.child(el().h_full().grow(*value as f32).min_w(3.0).radius(height / 2.0).fill(provider_color(look, provider)));
    }
    if whole > used {
        bar = bar.child(el().h_full().grow((whole - used) as f32));
    }
    bar
}

fn total_card(s: &State, look: Look, report: &Report, metric: Metric) -> El {
    let t = look.t;
    let totals = &report.totals;
    let whole = totals.of(metric);
    let first = match metric {
        Metric::Cost => format!("{} tokens", format_tokens(totals.tokens())),
        Metric::Tokens => format!("{} at API prices", format_usd(totals.cost_usd)),
    };
    let mut detail = format!("{first} · {} requests", format_tokens(totals.requests));
    if totals.tokens() > 0.0 {
        detail += &format!(" · {}% from cache", (totals.cache_hit_rate() * 100.0).round());
    }
    if totals.unpriced_tokens > 0.0 {
        detail += &format!(" · {} tokens unpriced", format_tokens(totals.unpriced_tokens));
    }
    let clear = s.settings.pages.usage.days.is_some().then(|| {
        row()
            .key("settings/usage/clear")
            .role("button")
            .label("Clear")
            .focusable(true)
            .h(20.0)
            .px(8.0)
            .gap(4.0)
            .center_y()
            .radius(10.0)
            .fill(t.hover)
            .hover(t.hover2)
            .no_window_drag()
            .child(text("Clear").font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2))
            .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink2))
            .on_press(|s: &mut State| s.usage_pick_days(None))
    });
    let summary = col()
        .grow(1.0)
        .min_w(280.0)
        .child(row().gap(8.0).center_y().child(small(look, period_label(report), t.ink3)).children(clear))
        .child(text(format_metric(metric, whole)).font(look.ui(weight(rune::TextStyle::new(26.0, 32.0), SEMIBOLD))).color(t.ink).mt(4.0))
        .child(text(detail).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(4.0).wrap());
    let providers: Vec<&(String, Totals)> =
        PROVIDERS.iter().filter_map(|(p, _)| report.providers.iter().find(|(provider, _)| provider == p)).collect();
    let split = (!providers.is_empty()).then(|| {
        let values: Vec<(String, f64)> = providers.iter().map(|(p, totals)| (p.clone(), totals.of(metric))).collect();
        let legend =
            providers.iter().enumerate().fold(row().w_full().justify_between().gap(16.0).mt(12.0), |legend, (i, (provider, totals))| {
                let line = row()
                    .gap(6.0)
                    .center_y()
                    .child(el().size(8.0, 8.0).radius(4.0).fill(provider_color(look, provider)))
                    .child(small(look, format!("{} · {}", provider_name(provider), format_share(totals.of(metric), whole)), t.ink2));
                let numbers = text(format!("{} · {} tokens", format_usd(totals.cost_usd), format_tokens(totals.tokens())))
                    .font(look.ui(weight(TEXT_13, MEDIUM)))
                    .color(t.ink)
                    .mt(2.0);
                let item = col().child(line).child(numbers);
                legend.child(if i > 0 { item.self_end() } else { item })
            });
        col().grow(1.0).min_w(280.0).child(split_bar(look, &values, whole, 10.0)).child(legend)
    });
    wide_card(look)
        .key("settings/usage/total")
        .role("group")
        .label("Total")
        .center_y()
        .gap(48.0)
        .px(24.0)
        .py(20.0)
        .child(summary)
        .children(split)
}

/// A calendar cell plus its gap (`size-[22px]`, `gap-1`): the step a drag counts days and weeks by.
pub const DAY_STEP: f32 = 26.0;

/// The calendar's day keys by week column and weekday row, `None` where a week starts late or ends early.
type Grid = Rc<Vec<Vec<Option<String>>>>;

/// The day a drag that pressed the cell at `column` and `row` is over now, `x` and `y` from that cell's corner; the
/// last one kept when the pointer is over no day.
fn day_under(grid: &Grid, column: usize, row: usize, x: f32, y: f32) -> Option<String> {
    let step = |at: usize, by: f32, len: usize| (at as isize + (by / DAY_STEP).floor() as isize).clamp(0, len as isize - 1) as usize;
    let column = step(column, x, grid.len());
    let week = &grid[column];
    week.get(step(row, y, week.len())).cloned().flatten()
}

fn drag_days(s: &mut State, drag: &Drag, grid: &Grid, column: usize, row: usize, key: &str) {
    let page = &mut s.settings.pages.usage;
    match drag.phase {
        Phase::Down => page.drag = Some((key.to_owned(), key.to_owned())),
        Phase::Move => {
            if let (Some(swept), Some(to)) = (page.drag.as_mut(), day_under(grid, column, row, drag.x, drag.y)) {
                swept.1 = to.clone();
                page.hovered = Some(to);
            }
        }
        Phase::Up => {
            if let Some(days) = page.drag.take().filter(|_| !drag.cancelled()) {
                s.usage_pick_days(Some(days));
            }
        }
    }
}

fn swept(drag: &Option<(String, String)>, key: &str) -> bool {
    drag.as_ref().is_some_and(|(a, b)| {
        let (from, to) = if a <= b { (a, b) } else { (b, a) };
        from.as_str() <= key && key <= to.as_str()
    })
}

fn day_detail(report: &Report, metric: Metric, hovered: Option<&str>) -> String {
    if let Some(day) = hovered.and_then(|key| report.calendar.iter().find(|day| day.key == key)) {
        return format!("{}: {} · {} tokens", day_label(&day.key, true), format_usd(day.cost_usd), format_tokens(day.tokens));
    }
    let (_, active, busiest) = calendar_summary(&report.calendar, metric);
    let mut line = format!("{active} active {}", if active == 1 { "day" } else { "days" });
    if let Some((label, value)) = busiest {
        line += &format!(". Busiest day {label} ({})", format_metric(metric, value));
    }
    line.push('.');
    line
}

fn calendar_card(s: &State, look: Look, report: &Report, metric: Metric) -> El {
    let t = look.t;
    let page = &s.settings.pages.usage;
    let weeks = calendar_weeks(&report.calendar);
    let levels = calendar_levels(&report.calendar, metric);
    let covered = covered_days(report);
    let picked = page.days.is_some();
    let shades = shades(look);
    let keys: Grid = Rc::new(weeks.iter().map(|week| week.days.iter().map(|day| day.as_ref().map(|d| d.key.clone())).collect()).collect());
    let mut grid = row().gap(4.0).child(WEEKDAYS.iter().fold(col().w(36.0).gap(4.0).pt(18.0), |days, label| {
        days.child(row().h(22.0).center_y().child(text(*label).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)))
    }));
    for (column_at, week) in weeks.into_iter().enumerate() {
        let mut column = col().gap(4.0).child(
            row()
                .h(14.0)
                .child(text(week.month.clone().unwrap_or_default()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap()),
        );
        for (row_at, day) in week.days.into_iter().enumerate() {
            column = column.child(match day {
                Some(day) => {
                    let level = levels.get(&day.key).copied().unwrap_or(0);
                    let on = covered.contains(&day.key);
                    let lit = if page.drag.is_some() { swept(&page.drag, &day.key) } else { on };
                    let (press, hover, sweep) = (day.key.clone(), day.key.clone(), day.key.clone());
                    let keys = keys.clone();
                    el().key(format!("settings/usage/day/{}", day.key))
                        .role("button")
                        .label(format!("{}: {}", day_label(&day.key, true), format_metric(metric, day.value(metric))))
                        .checked(picked && on)
                        .focusable(true)
                        .size(22.0, 22.0)
                        .radius(RADIUS_INLINE)
                        .fill(shades[level.min(5)])
                        .opacity(if lit { 1.0 } else { 0.35 })
                        .no_window_drag()
                        .on_hover_change(move |s: &mut State, inside: bool, _: &mut Tx| {
                            let page = &mut s.settings.pages.usage;
                            if inside {
                                page.hovered = Some(hover.clone());
                            } else if page.hovered.as_deref() == Some(hover.as_str()) {
                                page.hovered = None;
                            }
                        })
                        .on_drag(move |s: &mut State, drag: &mut Drag, _: &mut Tx| drag_days(s, drag, &keys, column_at, row_at, &sweep))
                        .on_press(move |s: &mut State| {
                            let day = Some((press.clone(), press.clone()));
                            if s.settings.pages.usage.days != day {
                                s.usage_pick_days(day);
                            }
                        })
                }
                None => el().size(22.0, 22.0),
            });
        }
        grid = grid.child(column);
    }
    let (total, _, _) = calendar_summary(&report.calendar, metric);
    let line = day_detail(report, metric, page.hovered.as_deref());
    let legend = shades.iter().fold(
        row().gap(4.0).mt(12.0).center_y().child(text("Less").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
        |legend, shade| legend.child(el().size(12.0, 12.0).radius(RADIUS_INLINE).fill(*shade)),
    );
    wide_card(look)
        .key("settings/usage/calendar")
        .role("group")
        .label("Past 90 days")
        .center_y()
        .gap(48.0)
        .px(24.0)
        .py(20.0)
        .child(col().child(text("Past 90 days").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).pl(40.0).mb(8.0)).child(grid))
        .child(
            col()
                .grow(1.0)
                .min_w(240.0)
                .child(text(format!("{} in 90 days", format_metric(metric, total))).font(look.ui(weight(TEXT_22, SEMIBOLD))).color(t.ink))
                .child(text(line).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(8.0).wrap().key("settings/usage/day-detail"))
                .child(small(look, HINT, t.ink3).mt(4.0))
                .child(legend.child(text("More").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))),
        )
}

fn project_key(project: &Project) -> String {
    if project.path.is_empty() { "outside".into() } else { project.path.clone() }
}

fn unit(project: &Project, count: usize) -> &'static str {
    match (project.milagre, count == 1) {
        (true, true) => "Chat",
        (true, false) => "Chats",
        (false, true) => "folder",
        (false, false) => "folders",
    }
}

fn project_row(s: &State, look: Look, report: &Report, project: &Project, metric: Metric, first: bool) -> El {
    let t = look.t;
    let page = &s.settings.pages.usage;
    let key = project_key(project);
    let open = page.open.get(&key).copied().unwrap_or(first);
    let all = page.all.contains(&key);
    let whole = report.totals.of(metric);
    let largest = report.projects.iter().map(|p| p.totals.of(metric)).fold(0.0, f64::max).max(1.0);
    let value = project.totals.of(metric);
    let name = if project.milagre {
        project.name.clone()
    } else {
        format!("{} · {} {}", project.name, project.count, unit(project, project.count))
    };
    let values: Vec<(String, f64)> = PROVIDERS.iter().map(|(p, _)| (p.to_string(), split_value(metric, &project.providers, p))).collect();
    let share = ((value / largest).max(0.02)) as f32;
    let toggle_key = key.clone();
    let head = col()
        .key(format!("settings/usage/project/{key}"))
        .role("button")
        .label(name.clone())
        .expanded(open)
        .focusable(true)
        .w_full()
        .gap(6.0)
        .px(8.0)
        .py(8.0)
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .on_press(move |s: &mut State| {
            let open = s.settings.pages.usage.open.get(&toggle_key).copied().unwrap_or(first);
            s.settings.pages.usage.open.insert(toggle_key.clone(), !open);
        })
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S14, t.ink4))
                .child(
                    text(name)
                        .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                        .color(if project.milagre { t.ink } else { t.ink2 })
                        .grow(1.0)
                        .min_w(0.0)
                        .truncate(),
                )
                .child(small(look, format_share(value, whole), t.ink3))
                .child(
                    text(format_metric(metric, value))
                        .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                        .color(t.ink)
                        .w(72.0)
                        .align(rune::Align::End),
                ),
        )
        .child(row().w_full().pl(22.0).child(split_bar(look, &values, value, 8.0).grow(share)).child(el().grow(1.0 - share)));
    let mut item = col().w_full().child(head);
    if open {
        let shown = if all { project.chats.len() } else { project.chats.len().min(FIRST_CHATS) };
        for chat in &project.chats[..shown] {
            let dot = chat.providers.first().map_or(Color::TRANSPARENT, |p| provider_color(look, p));
            let line = row()
                .h(32.0)
                .w_full()
                .gap(8.0)
                .pl(30.0)
                .pr(8.0)
                .center_y()
                .radius(RADIUS_CONTROL)
                .child(el().size(6.0, 6.0).radius(3.0).fill(dot))
                .child(
                    text(chat.title.clone())
                        .font(look.ui(weight(TEXT_13, REGULAR)))
                        .color(if chat.kind == "chat" { t.ink } else { t.ink2 })
                        .grow(1.0)
                        .min_w(0.0)
                        .truncate(),
                )
                .child(text(chat_meta(chat, report.generated_at)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap())
                .child(
                    text(format_metric(metric, chat.totals.of(metric)))
                        .font(look.ui(weight(TEXT_13, REGULAR)))
                        .color(t.ink)
                        .w(72.0)
                        .align(rune::Align::End),
                );
            item = item.child(match chat.session_id.filter(|_| chat.kind == "chat") {
                Some(session) => {
                    let path = project.path.clone();
                    line.key(format!("settings/usage/chat/{session}"))
                        .role("button")
                        .label(chat.title.clone())
                        .focusable(true)
                        .hover(t.hover)
                        .no_window_drag()
                        .on_press(move |s: &mut State| s.usage_open_chat(&path, session as ChatId))
                }
                None => line,
            });
        }
        let hidden = project.chats.len() - shown;
        if hidden > 0 {
            let more_key = key.clone();
            item = item.child(
                row()
                    .key(format!("settings/usage/project/{key}/more"))
                    .role("button")
                    .label(format!("Show {hidden} more {}", unit(project, hidden)))
                    .focusable(true)
                    .h(32.0)
                    .pl(44.0)
                    .center_y()
                    .no_window_drag()
                    .child(
                        text(format!("Show {hidden} more {}", unit(project, hidden))).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3),
                    )
                    .on_press(move |s: &mut State| {
                        s.settings.pages.usage.all.insert(more_key.clone());
                    }),
            );
        }
        if let Some((count, totals)) = project.more.as_ref().filter(|_| all) {
            item = item.child(
                row()
                    .h(32.0)
                    .pl(44.0)
                    .pr(8.0)
                    .gap(8.0)
                    .center_y()
                    .child(small(look, format!("{count} smaller {}", unit(project, *count)), t.ink3).grow(1.0))
                    .child(small(look, format_metric(metric, totals.of(metric)), t.ink3)),
            );
        }
        item = item.pb(8.0);
    }
    item
}

fn where_it_went(s: &State, look: Look, report: &Report, metric: Metric) -> El {
    let t = look.t;
    let mut list = card(look).key("settings/usage/where").role("group").label("Where it went").grow(1.0).min_w(420.0).padding(16.0).child(
        row()
            .justify_between()
            .gap(16.0)
            .px(8.0)
            .pb(8.0)
            .child(text("Where it went").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
            .child(small(look, format!("Projects and Chats, by {}", if metric == Metric::Cost { "cost" } else { "tokens" }), t.ink3)),
    );
    for (i, project) in report.projects.iter().enumerate() {
        list = list.child(project_row(s, look, report, project, metric, i == 0));
    }
    if let Some((count, totals)) = &report.more_projects {
        list = list.child(
            row()
                .justify_between()
                .px(8.0)
                .pt(8.0)
                .child(small(look, format!("{count} more {}", if *count == 1 { "Project" } else { "Projects" }), t.ink3))
                .child(small(look, format_metric(metric, totals.of(metric)), t.ink3)),
        );
    }
    list
}

fn models(look: Look, report: &Report, metric: Metric) -> El {
    let t = look.t;
    let largest = report.models.iter().map(|m| m.totals.of(metric)).fold(0.0, f64::max).max(1.0);
    let list = report.models.iter().fold(col().gap(10.0).mt(8.0), |list, model| {
        let value = if metric == Metric::Cost && !model.priced {
            text("Unpriced").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3)
        } else {
            text(format_metric(metric, model.totals.of(metric))).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)
        };
        let share = (model.totals.of(metric) / largest).max(0.01) as f32;
        list.child(
            col()
                .key(format!("settings/usage/model/{}", model.model))
                .child(
                    row()
                        .gap(8.0)
                        .center_y()
                        .child(logo(&model.provider, 12.0, t.ink))
                        .child(
                            text(model.model.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).truncate(),
                        )
                        .child(
                            text(format!("{}% cached", (model.totals.cache_hit_rate() * 100.0).round()))
                                .font(look.ui(weight(TEXT_11, REGULAR)))
                                .color(t.ink3),
                        )
                        .child(row().w(64.0).justify_end().child(value)),
                )
                .child(row().w_full().mt(6.0).child(el().h(4.0).radius(2.0).fill(t.hover2).grow(share)).child(el().grow(1.0 - share))),
        )
    });
    card(look)
        .key("settings/usage/models")
        .role("group")
        .label("Models")
        .padding(16.0)
        .child(text("Models").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
        .child(list)
}

fn token_mix(look: Look, totals: &Totals, metric: Metric) -> El {
    let t = look.t;
    let ink = |share: f32| t.surface.mix(t.ink, share);
    let value = |key: &str| if metric == Metric::Cost { totals.cost_of(key) } else { totals.count(key) };
    let bar = CATEGORIES
        .iter()
        .filter(|(key, _, _)| value(key) > 0.0)
        .fold(row().h(10.0).gap(2.0).mt(12.0).a11y_hidden(), |bar, (key, _, share)| {
            bar.child(el().h_full().grow(value(key) as f32).min_w(3.0).radius(5.0).fill(ink(*share)))
        });
    let list = CATEGORIES.iter().fold(col().gap(6.0).mt(12.0), |list, (key, label, share)| {
        list.child(
            row()
                .gap(8.0)
                .center_y()
                .child(el().size(8.0, 8.0).radius(4.0).fill(ink(*share)))
                .child(small(look, *label, t.ink2).grow(1.0))
                .child(small(look, format_tokens(totals.count(key)), t.ink3))
                .child(row().w(64.0).justify_end().child(small(look, format_usd(totals.cost_of(key)), t.ink))),
        )
    });
    let mut foot = format!(
        "{}% cache hit rate · cache reads saved about {}",
        (totals.cache_hit_rate() * 100.0).round(),
        format_usd(totals.cache_savings_usd)
    );
    if totals.reasoning > 0.0 {
        foot += &format!(" · {} reasoning tokens", format_tokens(totals.reasoning));
    }
    card(look)
        .key("settings/usage/mix")
        .role("group")
        .label("Token mix")
        .padding(16.0)
        .child(text("Token mix").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
        .child(bar)
        .child(list)
        .child(small(look, foot, t.ink3).mt(12.0).wrap())
}

fn pricing_line(report: &Report) -> Option<&'static str> {
    match report.pricing.as_str() {
        "ok" => None,
        "loading" => Some("Loading model prices…"),
        "stale" => Some("Model prices couldn't be refreshed; costs use the last list."),
        _ => Some("Model prices couldn't be loaded, so costs show $0 until they are."),
    }
}

/// The tab.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.usage;
    let metric = page.metric;
    let computer = s.usage_computer_label();
    let mut tab = col().key("settings/usage/analytics").w_full().gap(16.0);
    if let Some(error) = &page.report_error {
        tab = tab.child(
            text(format!("Couldn't read token usage: {error}"))
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.red_ink)
                .role("alert")
                .wrap(),
        );
    }
    let Some(report) = &page.report else {
        if page.report_error.is_none() {
            tab = tab.child(text("Loading usage…").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).role("status"));
        }
        return tab;
    };
    if report.refreshing {
        let words = if report.first_scan {
            "Reading the Claude Code and Codex transcripts for the first time. This can take a minute…"
        } else {
            "Reading new transcripts…"
        };
        tab = tab.child(small(look, words, t.ink3).role("status"));
    }
    if let Some(line) = pricing_line(report) {
        tab = tab.child(small(look, line, t.ink3));
    }
    tab = tab.child(total_card(s, look, report, metric)).child(calendar_card(s, look, report, metric));
    let empty = !report.refreshing && report.totals.tokens() == 0.0;
    tab = if empty {
        tab.child(
            card(look)
                .key("settings/usage/empty")
                .px(16.0)
                .py(40.0)
                .items_center()
                .child(text("No usage in this period").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(small(look, format!("Claude Code and Codex sessions on {computer} show here as they run."), t.ink3).mt(4.0)),
        )
    } else {
        tab.child(
            row()
                .w_full()
                .gap(16.0)
                .flex_wrap()
                .child(where_it_went(s, look, report, metric))
                .child(col().w(360.0).gap(16.0).child(models(look, report, metric)).child(token_mix(look, &report.totals, metric))),
        )
    };
    let updated = report
        .pricing_fetched_at
        .as_ref()
        .and_then(|at| parse_iso_ms(at))
        .map(|at| format!(" (updated {})", ago(at, report.generated_at as i64)))
        .unwrap_or_default();
    tab.child(
        text(format!(
            "Read from the Claude Code and Codex transcripts on {computer}, including sessions run outside Milagre. Costs are estimates at API prices from LiteLLM's model list{updated}, not your plan's bill. Kiro and Antigravity aren't counted."
        ))
        .font(look.ui(weight(TEXT_11, REGULAR)))
        .color(t.ink3)
        .w_full()
        .wrap(),
    )
}

/// `ago` (`main-sync.ts`): "just now", "5 min ago", "3 h ago", "2 d ago".
pub fn ago(at: i64, now: i64) -> String {
    let elapsed = now - at;
    if elapsed < MINUTE {
        "just now".into()
    } else if elapsed < HOUR {
        format!("{} min ago", elapsed / MINUTE)
    } else if elapsed < DAY {
        format!("{} h ago", elapsed / HOUR)
    } else {
        format!("{} d ago", elapsed / DAY)
    }
}
