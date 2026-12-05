//! Settings › Usage: plan usage, the analytics report and the shared token-usage rules.

use rune::{Env, Runtime};
use serde_json::json;

use super::report::{Day, Metric, calendar_levels, calendar_summary, calendar_weeks, day_label, format_share, format_tokens, format_usd};
use super::{Tab, scene};
use crate::app::{State, WINDOW_SIZE};
use crate::data::fixture::{ATLAS, HARBOR};
use crate::data::{FixtureSource, LOCAL};
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(0.0);
}

fn redraw(rt: &mut Runtime<State>) {
    rt.invalidate();
    rt.frame(0.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_shared_formats_match_main() {
    assert_eq!(format_usd(0.0), "$0");
    assert_eq!(format_usd(0.004), "<$0.01");
    assert_eq!(format_usd(56.7), "$56.70");
    assert_eq!(format_usd(345.6), "$346");
    assert_eq!(format_usd(1234.4), "$1,234");
    assert_eq!(format_tokens(980.0), "980");
    assert_eq!(format_tokens(12_400.0), "12.4k");
    assert_eq!(format_tokens(3_100_000.0), "3.1M");
    assert_eq!(format_tokens(270_000_000.0), "270M");
    assert_eq!(format_share(0.5, 100.0), "<1%");
    assert_eq!(format_share(30.0, 100.0), "30%");
    assert_eq!(day_label("2026-10-16", true), "Fri, Oct 16");
    assert_eq!(day_label("2026-10-16", false), "Oct 16");
}

#[test]
fn the_calendar_starts_on_monday_and_shades_by_fifths() {
    let days: Vec<Day> = (1..=10)
        .map(|d| Day { key: format!("2026-11-{d:02}"), start: d as f64, tokens: 0.0, cost_usd: if d == 3 { 0.0 } else { d as f64 } })
        .collect();
    let weeks = calendar_weeks(&days);
    assert_eq!(weeks[0].days.iter().filter(|day| day.is_none()).count(), 6, "Nov 1 2026 is a Sunday");
    assert_eq!(weeks[0].month.as_deref(), Some("Nov"));
    assert_eq!(weeks[1].month, None);
    let levels = calendar_levels(&days, Metric::Cost);
    assert_eq!(levels["2026-11-03"], 0);
    assert_eq!(levels["2026-11-10"], 5);
    let (total, active, busiest) = calendar_summary(&days, Metric::Cost);
    assert_eq!((total, active), (52.0, 9));
    assert_eq!(busiest, Some(("Nov 10".to_string(), 10.0)));
}

#[test]
fn plan_usage_lists_accounts_and_sets_a_default() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert_eq!(fixture.settings_host().calls_of("usage:accounts:cached").len(), 1);
    assert_eq!(fixture.settings_host().calls_of("usage:accounts:read").len(), 1);
    let shown = tree(&rt);
    assert!(shown.contains("Claude, 2 accounts"), "{shown}");
    assert!(shown.contains("82% used"));
    assert!(shown.contains("Claude didn't answer. Showing the last numbers."));
    assert!(rt.find(&row_key("Computer")).is_some());
    press(&mut rt, "settings/usage/claude/personal/default");
    assert_eq!(
        fixture.settings_host().calls_of("accounts:select").last().map(|call| call.args.clone()),
        Some(json!(["claude", "personal"]))
    );
    press(&mut rt, "settings/usage/display-value");
    press(&mut rt, "settings/usage/display/1");
    assert_eq!(rt.state.settings.store.usage_display, "remaining");
    assert!(tree(&rt).contains("18% left"));
    press(&mut rt, "settings/usage/refresh");
    assert_eq!(fixture.settings_host().calls_of("usage:accounts:read").len(), 3);
}

#[test]
fn plan_usage_shows_checking_while_the_host_is_slow_then_its_answer() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("usage:accounts:cached");
    fixture.settings_host().hold("usage:accounts:read");
    let mut rt = runtime(&fixture);
    let shown = tree(&rt);
    assert!(shown.contains("Checking account usage…"), "{shown}");
    assert!(!shown.contains("Claude, 2 accounts"));
    assert!(!rt.accessibility_action("settings/usage/refresh", rune::accesskit::Action::Click, None), "Refresh waits for the read");
    fixture.settings_host().release("usage:accounts:cached");
    fixture.settings_host().release("usage:accounts:read");
    rt.frame(0.0);
    let shown = tree(&rt);
    assert!(shown.contains("Claude, 2 accounts") && !shown.contains("Checking account usage…"), "{shown}");
    assert!(rt.accessibility_action("settings/usage/refresh", rune::accesskit::Action::Click, None));
}

#[test]
fn analytics_shows_loading_until_the_report_lands() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    fixture.settings_host().hold("token-usage:read");
    press(&mut rt, "settings/usage/tab/analytics");
    assert!(tree(&rt).contains("Loading usage…"));
    fixture.settings_host().release("token-usage:read");
    rt.frame(0.0);
    assert!(!tree(&rt).contains("Loading usage…"));
    assert!(rt.state.settings.pages.usage.report.is_some());
}

#[test]
fn plan_usage_reads_again_every_five_minutes_and_its_times_count_on() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let reads = || fixture.settings_host().calls_of("usage:accounts:read").len();
    assert!(tree(&rt).contains("Updated 4m ago"));
    rt.state.settings.clock = Some(crate::data::fixture::NOW + 3 * 3_600_000);
    rt.frame(super::NOW_EVERY + 0.1);
    assert!(tree(&rt).contains("Updated 3h ago"), "resets and Updated count on every 30 seconds");
    assert_eq!(reads(), 1);
    rt.frame(super::PLAN_EVERY);
    assert_eq!(reads(), 2, "plan usage is read again after five minutes");
    rt.state.usage_set_tab(Tab::Analytics);
    rt.frame(super::PLAN_EVERY * 2.0);
    assert_eq!(reads(), 2, "not while Analytics shows");
}

#[test]
fn a_report_still_refreshing_is_read_again() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/usage/tab/analytics");
    let reads = || fixture.settings_host().calls_of("token-usage:read").len();
    let before = reads();
    rt.frame(super::REPORT_POLL * 2.0);
    assert_eq!(reads(), before, "a finished report isn't read again");
    if let Some(report) = rt.state.settings.pages.usage.report.as_mut() {
        report.refreshing = true;
    }
    rt.state.usage_follow_report();
    rt.frame(super::REPORT_POLL + 0.1);
    assert_eq!(reads(), before + 1);
}

#[test]
fn a_failed_refresh_keeps_the_last_numbers() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    fixture.settings_host().call(LOCAL, "fixture:fail", json!(["usage:accounts:read"])).unwrap();
    press(&mut rt, "settings/usage/refresh");
    let shown = tree(&rt);
    assert!(shown.contains("Couldn't refresh account usage. Try again."), "{shown}");
    assert!(shown.contains("82% used"), "the last numbers stay");
    rt.state.usage_choose_computer(ATLAS);
    redraw(&mut rt);
    assert!(tree(&rt).contains("Couldn't refresh account usage. Try again."));
}

#[test]
fn analytics_reads_the_period_and_picks_days() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/usage/tab/analytics");
    assert_eq!(rt.state.settings.pages.usage.tab, Tab::Analytics);
    let request = fixture.settings_host().calls_of("token-usage:read").last().map(|call| call.args[0].clone()).unwrap_or_default();
    assert_eq!(request["range"], "7d");
    assert!(tree(&rt).contains("Past 7 days"));
    press(&mut rt, "settings/usage/range/2");
    assert!(tree(&rt).contains("Past 30 days"));
    press(&mut rt, "settings/usage/metric/1");
    assert_eq!(rt.state.settings.pages.usage.metric, Metric::Tokens);
    let day = rt.state.settings.pages.usage.report.as_ref().and_then(|r| r.calendar.last()).map(|d| d.key.clone()).unwrap_or_default();
    press(&mut rt, &format!("settings/usage/day/{day}"));
    let request = fixture.settings_host().calls_of("token-usage:read").last().map(|call| call.args[0].clone()).unwrap_or_default();
    assert_eq!(request["days"], json!({ "from": day, "to": day }));
    assert!(rt.find("settings/usage/clear").is_some());
    press(&mut rt, "settings/usage/clear");
    assert_eq!(rt.state.settings.pages.usage.days, None);
    press(&mut rt, "settings/usage/project//fixture/milagre-ade/more");
    assert!(tree(&rt).contains("2 smaller Chats"));
    press(&mut rt, "settings/usage/project//fixture/milagre-ade");
    assert!(!tree(&rt).contains("Port Settings to Rune"));
}

#[test]
fn analytics_shows_empty_and_failed_reads() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.usage_set_tab(Tab::Analytics);
    rt.state.usage_choose_computer(HARBOR);
    redraw(&mut rt);
    assert!(tree(&rt).contains("No usage in this period"));
    rt.state.usage_choose_computer(ATLAS);
    redraw(&mut rt);
    assert!(tree(&rt).contains("Couldn't read token usage: Could not reach atlas-mini."));
}

fn analytics(fixture: &FixtureSource) -> Runtime<State> {
    let mut rt = runtime(fixture);
    press(&mut rt, "settings/usage/tab/analytics");
    rt.frame(1.0);
    rt
}

fn calendar(rt: &Runtime<State>) -> Vec<String> {
    rt.state.settings.pages.usage.report.as_ref().map(|r| r.calendar.iter().map(|d| d.key.clone()).collect()).unwrap_or_default()
}

fn detail(rt: &Runtime<State>) -> String {
    rt.elements().into_iter().find(|e| e.key.as_deref() == Some("settings/usage/day-detail")).and_then(|e| e.text).unwrap_or_default()
}

fn escape(rt: &mut Runtime<State>) {
    rt.key(rune::KeyEvent { key: rune::Key::Escape, mods: rune::Mods::default() });
    rt.frame(0.0);
}

#[test]
fn cost_or_tokens_and_the_period_persist_but_picked_days_do_not() {
    let file = std::env::temp_dir().join(format!("milagre-rune-usage-prefs-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&file);
    assert_eq!(super::prefs::read(Some(&file)), (Metric::Cost, "7d".to_string()), "Cost over 7 days unless saved");
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.settings.pages.usage.prefs_file = Some(file.clone());
    press(&mut rt, "settings/usage/tab/analytics");
    press(&mut rt, "settings/usage/metric/1");
    press(&mut rt, "settings/usage/range/2");
    let day = calendar(&rt).pop().unwrap_or_default();
    press(&mut rt, &format!("settings/usage/day/{day}"));
    assert_eq!(super::prefs::read(Some(&file)), (Metric::Tokens, "30d".to_string()));
    let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap_or_default()).unwrap_or_default();
    assert_eq!(saved, json!({ super::prefs::KEY: { "metric": "tokens", "range": "30d" } }), "main's localStorage key and shape");
    let mut state = State::on_fixture(fixture.clone());
    state.settings.pages.usage = super::Model { prefs_file: Some(file.clone()), ..super::Model::default() };
    super::load(&mut state);
    let page = &state.settings.pages.usage;
    assert_eq!((page.metric, page.range.as_str(), page.days.clone()), (Metric::Tokens, "30d", None));
    std::fs::write(&file, r#"{"milagre.tokenUsage":{"metric":"bytes","range":"1y"}}"#).unwrap();
    assert_eq!(super::prefs::read(Some(&file)), (Metric::Cost, "7d".to_string()), "unknown values fall back");
    let _ = std::fs::remove_file(&file);
}

#[test]
fn escape_clears_picked_days_before_it_closes_settings() {
    let fixture = FixtureSource::new();
    let mut rt = analytics(&fixture);
    let day = calendar(&rt).pop().unwrap_or_default();
    press(&mut rt, &format!("settings/usage/day/{day}"));
    assert!(rt.state.settings.pages.usage.days.is_some());
    escape(&mut rt);
    assert_eq!(rt.state.settings.pages.usage.days, None);
    assert!(rt.state.settings.open, "the first Escape only clears the days");
    let request = fixture.settings_host().calls_of("token-usage:read").last().map(|call| call.args[0].clone()).unwrap_or_default();
    assert!(request.get("days").is_none(), "the period is read again");
    escape(&mut rt);
    assert!(!rt.state.settings.open);
}

#[test]
fn hovering_a_day_tells_its_cost_and_tokens() {
    let fixture = FixtureSource::new();
    let mut rt = analytics(&fixture);
    let summary = detail(&rt);
    assert!(summary.contains("active days"), "{summary}");
    let busy = rt.state.settings.pages.usage.report.as_ref().and_then(|r| r.calendar.iter().rev().find(|d| d.cost_usd > 0.0).cloned());
    let day = busy.expect("a busy day");
    let (x, y) = rt.find(&format!("settings/usage/day/{}", day.key)).expect("the day is drawn");
    rt.pointer_move(x, y);
    rt.frame(1.0);
    assert_eq!(rt.state.settings.pages.usage.hovered.as_deref(), Some(day.key.as_str()));
    let expected = format!("{}: {} · {} tokens", day_label(&day.key, true), format_usd(day.cost_usd), format_tokens(day.tokens));
    assert!(detail(&rt).contains(&expected), "{}", detail(&rt));
    rt.pointer_move(1.0, 1.0);
    rt.frame(1.0);
    assert!(detail(&rt).contains("active days"), "leaving the day brings the summary back");
}

#[test]
fn dragging_across_days_picks_them_all() {
    let fixture = FixtureSource::new();
    let mut rt = analytics(&fixture);
    let keys = calendar(&rt);
    let (from, to) = (keys[keys.len() - 10].clone(), keys[keys.len() - 3].clone());
    let (fx, fy) = rt.find(&format!("settings/usage/day/{from}")).expect("first day");
    let (tx, ty) = rt.find(&format!("settings/usage/day/{to}")).expect("last day");
    let reads = || fixture.settings_host().calls_of("token-usage:read").len();
    let before = reads();
    rt.pointer_down(fx, fy);
    rt.frame(0.0);
    rt.pointer_move((fx + tx) / 2.0, (fy + ty) / 2.0);
    rt.frame(0.0);
    rt.pointer_move(tx, ty);
    rt.frame(1.0);
    assert_eq!(rt.state.settings.pages.usage.drag, Some((from.clone(), to.clone())), "the sweep follows the pointer");
    let opacity = |rt: &Runtime<State>, key: &str| {
        let key = format!("settings/usage/day/{key}");
        rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key.as_str())).map(|e| e.opacity)
    };
    assert_eq!(opacity(&rt, &keys[keys.len() - 6]), Some(1.0), "days inside the sweep light up");
    assert_eq!(opacity(&rt, &keys[keys.len() - 1]), Some(0.35), "days outside it fade");
    rt.pointer_up(tx, ty);
    rt.frame(0.0);
    assert_eq!(rt.state.settings.pages.usage.days, Some((from.clone(), to.clone())));
    assert_eq!(rt.state.settings.pages.usage.drag, None);
    assert_eq!(reads(), before + 1, "one read for the whole sweep");
    let request = fixture.settings_host().calls_of("token-usage:read").last().map(|call| call.args[0].clone()).unwrap_or_default();
    assert_eq!(request["days"], json!({ "from": from, "to": to }));
    let (x, y) = rt.find(&format!("settings/usage/day/{to}")).expect("a day");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
    assert_eq!(rt.state.settings.pages.usage.days, Some((to.clone(), to.clone())), "a click picks one day");
    assert_eq!(reads(), before + 2, "a click reads once");
}

#[test]
fn a_chat_under_where_it_went_opens_and_settings_closes() {
    let fixture = FixtureSource::new();
    let mut rt = analytics(&fixture);
    if let Some(report) = rt.state.settings.pages.usage.report.as_mut() {
        report.projects[0].chats[0].session_id = Some(62);
    }
    redraw(&mut rt);
    let archived = rt.state.settings.pages.usage.report.as_ref().map(|r| r.projects[0].chats[2].clone()).expect("an archived Chat");
    assert_eq!(archived.kind, "archived");
    assert!(archived.session_id.is_none_or(|id| rt.find(&format!("settings/usage/chat/{id}")).is_none()), "only live Chats open");
    press(&mut rt, "settings/usage/chat/62");
    assert!(!rt.state.settings.open);
    assert_eq!(rt.state.open.as_deref(), Some("/fixture/milagre-ade#62"));
}

#[test]
fn the_sidebar_meters_read_the_numbers_settings_shows() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let mut plan = Vec::new();
    let mut meters = Vec::new();
    rt.update(|s, _| {
        plan = s.settings.pages.usage.plan.clone().expect("the plan is read");
        meters = s.model.usage.clone();
    });
    let defaults: Vec<(String, Vec<f32>)> = plan
        .iter()
        .filter(|entry| entry.default && !entry.windows.is_empty())
        .map(|entry| (entry.provider.clone(), entry.windows.iter().map(|w| w.used_percent as f32).collect()))
        .collect();
    let shown: Vec<(String, Vec<f32>)> = meters
        .iter()
        .filter(|row| !row.windows.is_empty())
        .map(|row| (row.provider.id().to_owned(), row.windows.iter().map(|(_, used)| *used).collect()))
        .collect();
    assert!(!shown.is_empty(), "the sidebar has meters");
    assert_eq!(shown, defaults, "the sidebar and Settings › Usage read different usage");
}
