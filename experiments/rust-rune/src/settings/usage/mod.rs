//! Settings › Usage (`token-usage/TokenUsagePage.tsx`): its own title row, Computer select and toolbar over the whole
//! content area, with the Plan usage and Analytics tabs.

pub mod analytics;
pub mod plan;
pub mod prefs;
pub mod report;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use rune::{El, col, row, text};
use serde_json::json;

use super::nav::Section;
use super::rows::{row_key, select_w};
use crate::app::State;
use crate::data::{ChatId, LOCAL, ScopeKey};
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;
use report::{Metric, RANGES, Report};

/// The open tab.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tab {
    #[default]
    Plan,
    Analytics,
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub tab: Tab,
    /// [`LOCAL`] or a paired computer's id.
    pub computer: String,
    pub plan: Option<Vec<plan::Entry>>,
    pub plan_loading: bool,
    pub plan_error: Option<String>,
    /// Why Set as default failed, by provider.
    pub default_errors: BTreeMap<String, String>,
    pub metric: Metric,
    /// `TokenUsageRange`.
    pub range: String,
    /// Days picked on the calendar, both included.
    pub days: Option<(String, String)>,
    /// The day under the pointer, which the calendar's detail line describes.
    pub hovered: Option<String>,
    /// Days swept so far by a drag across the calendar, from the pressed one to the one under the pointer.
    pub drag: Option<(String, String)>,
    /// Where Cost or Tokens and the period persist ([`prefs::file`]).
    pub prefs_file: Option<PathBuf>,
    pub report: Option<Report>,
    pub report_error: Option<String>,
    /// Where it went: Projects toggled open or shut, and those showing every Chat.
    pub open: BTreeMap<String, bool>,
    pub all: BTreeSet<String>,
    /// The time resets and "Updated" count from, moved on every [`NOW_EVERY`] seconds.
    pub now: i64,
}

/// How often resets and "Updated 5 min ago" count on (`useDisplayNow(30_000)`).
pub const NOW_EVERY: f64 = 30.0;
/// How often plan usage is read again while it shows (`useAccountUsage`'s five minutes).
pub const PLAN_EVERY: f64 = 5.0 * 60.0;
/// How often a report the host is still refreshing is read again (`REFRESHING_POLL_MS`).
pub const REPORT_POLL: f64 = 2.5;

fn shown_now(s: &State) -> i64 {
    s.settings.clock.unwrap_or_else(now)
}

fn tick_now(s: &mut State) -> bool {
    if !s.settings_showing(Section::Usage) {
        return false;
    }
    s.settings.pages.usage.now = shown_now(s);
    true
}

fn tick_plan(s: &mut State) -> bool {
    if !s.settings_showing(Section::Usage) || s.settings.pages.usage.tab != Tab::Plan {
        return false;
    }
    s.usage_read_plan(true);
    true
}

fn poll_report(s: &mut State) {
    let page = &s.settings.pages.usage;
    if s.settings_showing(Section::Usage) && page.tab == Tab::Analytics && page.report.as_ref().is_some_and(|r| r.refreshing) {
        s.usage_read_report();
    }
}

/// The page's "now": the fixture clock in tests, the real one in the app.
pub fn now() -> i64 {
    crate::data::settings_host::usage::clock()
}

/// Reads the page's data into the window's settings.
/// `token-usage:changed`: Analytics reads its report again.
pub fn follow_tokens(s: &mut State) {
    if s.settings.pages.usage.tab == Tab::Analytics {
        s.usage_read_report();
    }
}

pub fn load(s: &mut State) {
    let previous = std::mem::take(&mut s.settings.pages.usage);
    let prefs_file = previous.prefs_file.or_else(prefs::file);
    let (metric, range) = if previous.range.is_empty() { prefs::read(prefs_file.as_deref()) } else { (previous.metric, previous.range) };
    s.settings.pages.usage =
        Model { tab: previous.tab, computer: LOCAL.into(), metric, range, prefs_file, now: shown_now(s), ..Model::default() };
    s.timers.every("settings/usage/now", NOW_EVERY, tick_now);
    s.usage_read_plan(false);
    if s.settings.pages.usage.tab == Tab::Analytics {
        s.usage_read_report();
    }
}

fn pill_tabs(
    look: Look,
    key: &str,
    label: &str,
    items: &[&str],
    selected: Option<usize>,
    pick: impl Fn(&mut State, usize) + Clone + 'static,
) -> El {
    let t = look.t;
    let mut list = row().key(key).role("tablist").label(label).padding(2.0).radius(RADIUS_CONTROL).fill(t.hover);
    for (i, item) in items.iter().enumerate() {
        let on = selected == Some(i);
        let pick = pick.clone();
        let tab = row()
            .key(format!("{key}/{i}"))
            .role("tab")
            .label(*item)
            .checked(on)
            .focusable(true)
            .h(28.0)
            .px(12.0)
            .center()
            .radius(RADIUS_CHIP)
            .no_window_drag()
            .child(text(*item).font(look.ui(weight(TEXT_12, MEDIUM))).color(if on { t.ink } else { t.ink2 }).nowrap())
            .on_press(move |s: &mut State| pick(s, i));
        list = list.child(if on { with_shadows(tab.fill(t.surface), shadow_card(t)) } else { tab });
    }
    list
}

fn view_tabs(s: &State, look: Look) -> El {
    let t = look.t;
    let current = s.settings.pages.usage.tab;
    [(Tab::Plan, "Plan usage", "plan"), (Tab::Analytics, "Analytics", "analytics")].into_iter().fold(
        row().role("tablist").label("Usage view").grow(1.0).min_w(0.0).gap(24.0),
        |list, (tab, label, id)| {
            let on = current == tab;
            list.child(
                row()
                    .key(format!("settings/usage/tab/{id}"))
                    .role("tab")
                    .label(label)
                    .checked(on)
                    .focusable(true)
                    .h(32.0)
                    .center_y()
                    .border_sides([0.0, 0.0, 2.0, 0.0], if on { t.ink } else { rune::Color::TRANSPARENT })
                    .no_window_drag()
                    .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(if on { t.ink } else { t.ink3 }))
                    .on_press(move |s: &mut State| s.usage_set_tab(tab)),
            )
        },
    )
}

fn toolbar(s: &State, look: Look, layer: &mut Layer) -> El {
    let page = &s.settings.pages.usage;
    let right = match page.tab {
        Tab::Plan => plan::controls(s, look, layer),
        Tab::Analytics => {
            let metric = usize::from(page.metric == Metric::Tokens);
            let range = page.days.is_none().then(|| RANGES.iter().position(|(v, _, _)| *v == page.range)).flatten();
            let shorts: Vec<&str> = RANGES.iter().map(|(_, _, short)| *short).collect();
            row()
                .gap(8.0)
                .center_y()
                .child(pill_tabs(look, "settings/usage/metric", "Show", &["Cost", "Tokens"], Some(metric), |s, i| {
                    s.usage_set_metric(if i == 1 { Metric::Tokens } else { Metric::Cost })
                }))
                .child(pill_tabs(look, "settings/usage/range", "Period", &shorts, range, |s, i| s.usage_set_range(RANGES[i].0)))
        }
    };
    row().key("settings/usage/toolbar").w_full().gap(16.0).center_y().child(view_tabs(s, look)).child(right)
}

fn computer_menu(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let computers = s.settings_computers();
    if computers.is_empty() {
        return None;
    }
    let this_mac = s.settings_this_mac();
    let mut ids = vec![LOCAL.to_string()];
    let mut labels = vec![if this_mac.is_empty() { "This Mac".to_string() } else { this_mac }];
    for (id, name, _) in computers {
        ids.push(id);
        labels.push(name);
    }
    let selected = ids.iter().position(|id| *id == s.settings.pages.usage.computer).unwrap_or(0);
    let refs: Vec<&str> = labels.iter().map(String::as_str).collect();
    let menu = select_w(look, s, "settings/usage/computer", "Computer", &refs, selected, 200.0, layer, move |s, i, _| {
        s.usage_choose_computer(&ids[i])
    });
    Some(row().key(row_key("Computer")).child(menu))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let body = match s.settings.pages.usage.tab {
        Tab::Plan => plan::view(s, look, s.settings.pages.usage.now),
        Tab::Analytics => analytics::view(s, look),
    };
    let content = col()
        .key("settings/usage")
        .w_full()
        .max_w(1120.0)
        .gap(16.0)
        .px(24.0)
        .pt(56.0)
        .pb(40.0)
        .child(
            row()
                .w_full()
                .gap(16.0)
                .center_y()
                .justify_between()
                .child(text("Usage").font(look.ui(weight(TEXT_22, SEMIBOLD))).color(t.ink).role("heading").level(1))
                .children(computer_menu(s, look, layer)),
        )
        .child(toolbar(s, look, layer))
        .child(body.role("tabpanel"));
    let page = &s.settings.pages.usage;
    let content = if page.tab == Tab::Analytics && page.days.is_some() {
        content.on_escape(|s: &mut State, _: &mut rune::Tx| s.usage_pick_days(None))
    } else {
        content
    };
    scroll_area(look, "settings/usage-scroll", row().w_full().justify_center().child(content), 0.0).grow(1.0).h_full()
}

/// The Plan usage tab as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.settings.pages.usage = Model::default();
    s.open_settings(Some(Section::Usage));
    s.settings.query.focused = false;
}

/// The Analytics tab over the past 30 days, by cost.
pub fn scene_analytics(s: &mut State) {
    scene(s);
    s.usage_set_range("30d");
    s.usage_set_tab(Tab::Analytics);
}

/// The Analytics tab on one picked day, by tokens.
pub fn scene_day(s: &mut State) {
    scene_analytics(s);
    s.usage_set_metric(Metric::Tokens);
    let day =
        s.settings.pages.usage.report.as_ref().and_then(|r| r.calendar.iter().rev().find(|d| d.cost_usd > 0.0)).map(|d| d.key.clone());
    s.usage_pick_days(day.map(|d| (d.clone(), d)));
}

/// A drag sweeping the last week of the calendar, the pointer over its last day.
pub fn scene_sweep(s: &mut State) {
    scene_analytics(s);
    let keys: Vec<String> =
        s.settings.pages.usage.report.as_ref().map(|r| r.calendar.iter().map(|d| d.key.clone()).collect()).unwrap_or_default();
    if let [.., from, _, _, _, _, _, to] = keys.as_slice() {
        s.settings.pages.usage.drag = Some((from.clone(), to.clone()));
        s.settings.pages.usage.hovered = Some(to.clone());
    }
}

/// The paired computer with no token usage yet.
pub fn scene_empty(s: &mut State) {
    scene_analytics(s);
    s.usage_choose_computer(crate::data::fixture::HARBOR);
}

/// Both reads failing.
pub fn scene_error(s: &mut State) {
    let _ = s.settings_call(LOCAL, "fixture:fail", json!(["usage:accounts:read"]));
    let _ = s.settings_call(LOCAL, "fixture:fail", json!(["usage:accounts:cached"]));
    scene(s);
}

impl State {
    /// The shown computer's name, "this Mac" for this one.
    pub fn usage_computer_label(&self) -> String {
        let id = &self.settings.pages.usage.computer;
        if id == LOCAL {
            return "this Mac".into();
        }
        self.settings_computers().into_iter().find(|(c, _, _)| c == id).map_or_else(|| "that computer".into(), |(_, name, _)| name)
    }

    /// The name Set as default's tooltip uses: this Mac's name, or the paired computer's.
    pub fn usage_computer_name(&self) -> String {
        if self.settings.pages.usage.computer == LOCAL {
            let mac = self.settings_this_mac();
            return if mac.is_empty() { "this Mac".into() } else { mac };
        }
        self.usage_computer_label()
    }

    /// `useAccountUsage`: the saved numbers, then a fresh read (`refresh` reads at once).
    pub fn usage_read_plan(&mut self, refresh: bool) {
        let computer = self.settings.pages.usage.computer.clone();
        self.settings.pages.usage.plan_loading = true;
        if !refresh {
            let shown = computer.clone();
            self.settings_request("usage/cached", &computer, "usage:accounts:cached", json!([]), move |s, cached| {
                let page = &mut s.settings.pages.usage;
                if let Ok(cached) = cached
                    && page.computer == shown
                    && page.plan_loading
                {
                    page.plan = Some(plan::read(&cached));
                }
            });
        }
        self.timers.every("settings/usage/plan", PLAN_EVERY, tick_plan);
        let shown = computer.clone();
        self.settings_request("usage/plan", &computer, "usage:accounts:read", json!([]), move |s, answer| {
            let page = &mut s.settings.pages.usage;
            if page.computer != shown {
                return;
            }
            page.plan_loading = false;
            match answer {
                Ok(value) => {
                    page.plan = Some(plan::read(&value));
                    page.plan_error = None;
                }
                Err(_) => {
                    if let Some(entries) = page.plan.as_mut() {
                        plan::keep_last_known(entries);
                    }
                    page.plan_error = Some(plan::REFRESH_FAILED.into());
                }
            }
        });
    }

    /// Set as default: the account becomes the provider's computer default on this computer.
    pub fn usage_set_default(&mut self, provider: &str, account: &str) {
        self.settings.pages.usage.default_errors.remove(provider);
        let provider_ = provider.to_string();
        self.settings_request(
            format!("usage/default/{provider}"),
            LOCAL,
            "accounts:select",
            json!([provider, account]),
            move |s, answer| match answer {
                Ok(_) => s.usage_read_plan(false),
                Err(error) => {
                    s.settings.pages.usage.default_errors.insert(provider_, error.to_string());
                }
            },
        );
    }

    /// `readTokenUsage` for the shown period.
    pub fn usage_read_report(&mut self) {
        let page = &self.settings.pages.usage;
        let computer = page.computer.clone();
        let mut request = json!({ "range": page.range, "timeZone": crate::settings::notifications::local_zone() });
        if let Some((from, to)) = &page.days {
            request["days"] = json!({ "from": from, "to": to });
        }
        let shown = computer.clone();
        self.settings_request("usage/report", &computer, "token-usage:read", json!([request]), move |s, answer| {
            let page = &mut s.settings.pages.usage;
            if page.computer != shown {
                return;
            }
            match answer {
                Ok(value) => {
                    page.report = Some(Report::read(&value));
                    page.report_error = None;
                }
                Err(error) => page.report_error = Some(error.to_string()),
            }
            s.usage_follow_report();
        });
    }

    /// A report the host is still refreshing is read again in 2.5 seconds.
    pub fn usage_follow_report(&mut self) {
        if self.settings.pages.usage.report.as_ref().is_some_and(|r| r.refreshing) {
            self.timers.after("settings/usage/report", REPORT_POLL, poll_report);
        }
    }

    pub fn usage_set_tab(&mut self, tab: Tab) {
        self.settings.pages.usage.tab = tab;
        match tab {
            Tab::Analytics => self.usage_read_report(),
            Tab::Plan => self.usage_read_plan(false),
        }
    }

    pub fn usage_set_metric(&mut self, metric: Metric) {
        let page = &mut self.settings.pages.usage;
        page.metric = metric;
        prefs::write(page.prefs_file.as_deref(), page.metric, &page.range);
    }

    pub fn usage_set_range(&mut self, range: &str) {
        let page = &mut self.settings.pages.usage;
        page.range = range.into();
        page.days = None;
        prefs::write(page.prefs_file.as_deref(), page.metric, &page.range);
        if page.tab == Tab::Analytics {
            self.usage_read_report();
        }
    }

    /// Shows only the days picked on the calendar, or the period again with `None`.
    pub fn usage_pick_days(&mut self, days: Option<(String, String)>) {
        self.settings.pages.usage.days = days.map(|(a, b)| if a <= b { (a, b) } else { (b, a) });
        self.usage_read_report();
    }

    /// A Chat named under Where it went: Settings closes on that Chat, on the computer whose transcripts it reads.
    pub fn usage_open_chat(&mut self, project: &str, session: ChatId) {
        let key = ScopeKey::project(&self.settings.pages.usage.computer, project).chat_key(session);
        self.close_settings();
        self.open_chat(&key);
    }

    /// Shows `computer`'s usage, its picked days cleared.
    pub fn usage_choose_computer(&mut self, computer: &str) {
        let page = &mut self.settings.pages.usage;
        page.computer = computer.into();
        page.days = None;
        page.plan = None;
        page.plan_error = None;
        page.default_errors.clear();
        page.report = None;
        page.report_error = None;
        page.open.clear();
        page.all.clear();
        match page.tab {
            Tab::Plan => self.usage_read_plan(false),
            Tab::Analytics => self.usage_read_report(),
        }
    }
}
