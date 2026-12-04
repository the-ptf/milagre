//! `packages/shared/src/token-usage.ts`: the `TokenUsageReport` `token-usage:read` answers, read from its JSON, and
//! the rules the Analytics tab draws it with.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use crate::logic::usage::time::{civil_from_days, days_from_civil};

/// `TOKEN_USAGE_RANGES`: value, label and the toolbar's short label.
pub const RANGES: [(&str, &str, &str); 4] =
    [("24h", "Past 24 hours", "24h"), ("7d", "Past 7 days", "7d"), ("30d", "Past 30 days", "30d"), ("90d", "Past 90 days", "90d")];

/// `TOKEN_USAGE_PROVIDERS`, with `TOKEN_USAGE_PROVIDER_COLORS`.
pub const PROVIDERS: [(&str, u32); 2] = [("claude", 0xD4704F), ("codex", 0x6A86FF)];

/// `TOKEN_CATEGORIES` in `TOKEN_CATEGORY_INK` order (lightest first), with how much ink each mixes in.
pub const CATEGORIES: [(&str, &str, f32); 4] =
    [("cacheRead", "Cache read", 0.22), ("cacheWrite", "Cache write", 0.45), ("input", "Input", 0.68), ("output", "Output", 0.9)];

/// `TokenUsageMetric`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Metric {
    #[default]
    Cost,
    Tokens,
}

/// `TokenUsageTotals`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Totals {
    pub input: f64,
    pub cache_read: f64,
    pub cache_write: f64,
    pub output: f64,
    pub reasoning: f64,
    pub requests: f64,
    pub cost_usd: f64,
    /// `cost` by category key.
    pub cost: BTreeMap<String, f64>,
    pub cache_savings_usd: f64,
    pub unpriced_tokens: f64,
}

fn num(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn text(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

impl Totals {
    pub fn read(value: &Value) -> Totals {
        let cost = value["cost"]
            .as_object()
            .map(|map| map.iter().map(|(k, v)| (k.clone(), v.as_f64().unwrap_or(0.0))).collect())
            .unwrap_or_default();
        Totals {
            input: num(value, "input"),
            cache_read: num(value, "cacheRead"),
            cache_write: num(value, "cacheWrite"),
            output: num(value, "output"),
            reasoning: num(value, "reasoning"),
            requests: num(value, "requests"),
            cost_usd: num(value, "costUsd"),
            cost,
            cache_savings_usd: num(value, "cacheSavingsUsd"),
            unpriced_tokens: num(value, "unpricedTokens"),
        }
    }

    /// `tokenTotal`.
    pub fn tokens(&self) -> f64 {
        self.input + self.cache_read + self.cache_write + self.output
    }

    /// `cacheHitRate`.
    pub fn cache_hit_rate(&self) -> f64 {
        let read = self.input + self.cache_read + self.cache_write;
        if read > 0.0 { self.cache_read / read } else { 0.0 }
    }

    /// `metricOf`.
    pub fn of(&self, metric: Metric) -> f64 {
        match metric {
            Metric::Cost => self.cost_usd,
            Metric::Tokens => self.tokens(),
        }
    }

    /// A category's tokens.
    pub fn count(&self, key: &str) -> f64 {
        match key {
            "input" => self.input,
            "cacheRead" => self.cache_read,
            "cacheWrite" => self.cache_write,
            _ => self.output,
        }
    }

    /// A category's cost.
    pub fn cost_of(&self, key: &str) -> f64 {
        self.cost.get(key).copied().unwrap_or(0.0)
    }
}

/// `TokenUsageSplit`: provider to (tokens, cost).
pub type Split = BTreeMap<String, (f64, f64)>;

fn split(value: &Value) -> Split {
    value.as_object().map(|map| map.iter().map(|(k, v)| (k.clone(), (num(v, "tokens"), num(v, "costUsd")))).collect()).unwrap_or_default()
}

/// `splitValue`.
pub fn split_value(metric: Metric, split: &Split, provider: &str) -> f64 {
    split.get(provider).map_or(0.0, |(tokens, cost)| if metric == Metric::Cost { *cost } else { *tokens })
}

/// `TokenUsageDay`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Day {
    pub key: String,
    pub start: f64,
    pub tokens: f64,
    pub cost_usd: f64,
}

impl Day {
    pub fn value(&self, metric: Metric) -> f64 {
        if metric == Metric::Cost { self.cost_usd } else { self.tokens }
    }
}

/// `TokenUsageChat`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chat {
    pub session_id: Option<i64>,
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
    pub providers: Vec<String>,
    pub totals: Totals,
    pub last_at: f64,
}

/// `TokenUsageProject`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Project {
    pub path: String,
    pub name: String,
    pub milagre: bool,
    pub totals: Totals,
    pub providers: Split,
    pub count: usize,
    pub chats: Vec<Chat>,
    pub more: Option<(usize, Totals)>,
}

/// `TokenUsageModel`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Model {
    pub provider: String,
    pub model: String,
    pub priced: bool,
    pub totals: Totals,
}

/// `TokenUsageReport`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub range: String,
    pub days: Option<(String, String)>,
    pub since: f64,
    pub until: f64,
    pub generated_at: f64,
    pub refreshing: bool,
    pub first_scan: bool,
    pub pricing: String,
    pub pricing_fetched_at: Option<String>,
    pub totals: Totals,
    pub calendar: Vec<Day>,
    pub providers: Vec<(String, Totals)>,
    pub models: Vec<Model>,
    pub projects: Vec<Project>,
    pub more_projects: Option<(usize, Totals)>,
}

fn more(value: &Value) -> Option<(usize, Totals)> {
    value.as_object().map(|_| (num(value, "count") as usize, Totals::read(&value["totals"])))
}

fn list<T>(value: &Value, read: impl Fn(&Value) -> T) -> Vec<T> {
    value.as_array().map(|items| items.iter().map(read).collect()).unwrap_or_default()
}

impl Report {
    pub fn read(value: &Value) -> Report {
        let days = value.get("days").filter(|days| days.is_object()).map(|days| (text(days, "from"), text(days, "to")));
        Report {
            range: text(value, "range"),
            days,
            since: num(value, "since"),
            until: num(value, "until"),
            generated_at: num(value, "generatedAt"),
            refreshing: value["refreshing"] == true,
            first_scan: value["firstScan"] == true,
            pricing: text(&value["pricing"], "status"),
            pricing_fetched_at: value["pricing"]["fetchedAt"].as_str().map(str::to_owned),
            totals: Totals::read(&value["totals"]),
            calendar: list(&value["calendar"], |day| Day {
                key: text(day, "key"),
                start: num(day, "start"),
                tokens: num(day, "tokens"),
                cost_usd: num(day, "costUsd"),
            }),
            providers: list(&value["providers"], |entry| (text(entry, "provider"), Totals::read(&entry["totals"]))),
            models: list(&value["models"], |model| Model {
                provider: text(model, "provider"),
                model: text(model, "model"),
                priced: model["priced"] == true,
                totals: Totals::read(&model["totals"]),
            }),
            projects: list(&value["projects"], |project| Project {
                path: text(project, "path"),
                name: text(project, "name"),
                milagre: project["milagre"] == true,
                totals: Totals::read(&project["totals"]),
                providers: split(&project["providers"]),
                count: num(project, "count") as usize,
                chats: list(&project["chats"], |chat| Chat {
                    session_id: chat["sessionId"].as_i64(),
                    kind: text(chat, "kind"),
                    title: text(chat, "title"),
                    detail: chat["detail"].as_str().map(str::to_owned),
                    providers: list(&chat["providers"], |p| p.as_str().unwrap_or_default().to_string()),
                    totals: Totals::read(&chat["totals"]),
                    last_at: num(chat, "lastAt"),
                }),
                more: more(&project["more"]),
            }),
            more_projects: more(&value["moreProjects"]),
        }
    }
}

fn group_thousands(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// `formatUsd`: $1,234 · $56.70 · $0.42 · <$0.01.
pub fn format_usd(value: f64) -> String {
    if value <= 0.0 {
        "$0".into()
    } else if value < 0.01 {
        "<$0.01".into()
    } else if value >= 1000.0 {
        format!("${}", group_thousands(value.round() as u64))
    } else if value >= 100.0 {
        format!("${value:.0}")
    } else {
        format!("${value:.2}")
    }
}

/// `formatTokenCount`: 980, 12.4k, 3.1M, 27.9B.
pub fn format_tokens(tokens: f64) -> String {
    let abs = tokens.abs();
    if abs < 1000.0 {
        return format!("{}", tokens.round());
    }
    for (size, unit) in [(1e12, "T"), (1e9, "B"), (1e6, "M"), (1e3, "k")] {
        if abs >= size {
            let value = tokens / size;
            let shown = if value >= 100.0 { value.round() } else { (value * 10.0).round() / 10.0 };
            return format!("{shown}{unit}");
        }
    }
    format!("{tokens}")
}

/// `formatShare`.
pub fn format_share(part: f64, whole: f64) -> String {
    if whole <= 0.0 || part <= 0.0 {
        return "0%".into();
    }
    let share = part / whole * 100.0;
    if share < 1.0 { "<1%".into() } else { format!("{}%", share.round()) }
}

/// `formatMetric`.
pub fn format_metric(metric: Metric, value: f64) -> String {
    match metric {
        Metric::Cost => format_usd(value),
        Metric::Tokens => format_tokens(value),
    }
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/// A day key's civil date and its weekday, Monday 0.
fn civil(key: &str) -> Option<(i64, i64, i64, i64)> {
    let mut parts = key.split('-').map(|part| part.parse::<i64>().ok());
    let (y, m, d) = (parts.next()??, parts.next()??, parts.next()??);
    let days = days_from_civil(y, m, d);
    Some((y, m, d, (days + 3).rem_euclid(7)))
}

/// `dayLabel`: "Oct 16", or "Thu, Oct 16".
pub fn day_label(key: &str, weekday: bool) -> String {
    let Some((_, m, d, w)) = civil(key) else { return key.to_string() };
    let date = format!("{} {d}", MONTHS[(m - 1).clamp(0, 11) as usize]);
    if weekday { format!("{}, {date}", WEEKDAYS[w as usize]) } else { date }
}

/// `periodLabel`.
pub fn period_label(report: &Report) -> String {
    if let Some((from, to)) = &report.days {
        return if from == to { day_label(from, true) } else { format!("{} – {}", day_label(from, false), day_label(to, false)) };
    }
    RANGES.iter().find(|(value, _, _)| *value == report.range).map(|(_, label, _)| label.to_string()).unwrap_or_default()
}

/// `coveredDays`.
pub fn covered_days(report: &Report) -> BTreeSet<String> {
    let mut covered = BTreeSet::new();
    for (i, day) in report.calendar.iter().enumerate() {
        let end = report.calendar.get(i + 1).map_or(f64::INFINITY, |next| next.start);
        if day.start < report.until && end > report.since {
            covered.insert(day.key.clone());
        }
    }
    covered
}

/// One calendar column: the month it starts, then seven days, Monday first.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Week {
    pub month: Option<String>,
    pub days: Vec<Option<Day>>,
}

/// `calendarWeeks`.
pub fn calendar_weeks(calendar: &[Day]) -> Vec<Week> {
    let mut weeks: Vec<Week> = Vec::new();
    let Some(first) = calendar.first() else { return weeks };
    let mut week: Vec<Option<Day>> = vec![None; civil(&first.key).map_or(0, |c| c.3 as usize)];
    let flush = |week: &mut Vec<Option<Day>>, weeks: &mut Vec<Week>| {
        let first = week.iter().flatten().next().map(|day| day.key.clone());
        let previous = weeks.last().and_then(|w| w.days.iter().flatten().next()).map(|day| day.key.clone());
        let month = first
            .as_ref()
            .filter(|first| previous.as_ref().is_none_or(|p| p[..7] != first[..7]))
            .and_then(|first| civil(first))
            .map(|c| MONTHS[(c.1 - 1) as usize].to_string());
        week.resize(7, None);
        weeks.push(Week { month, days: std::mem::take(week) });
    };
    for day in calendar {
        week.push(Some(day.clone()));
        if week.len() == 7 {
            flush(&mut week, &mut weeks);
        }
    }
    if !week.is_empty() {
        flush(&mut week, &mut weeks);
    }
    weeks
}

/// `calendarLevels`: 0 to 5 per day key, from the fifths of the busy days.
pub fn calendar_levels(calendar: &[Day], metric: Metric) -> BTreeMap<String, usize> {
    let mut busy: Vec<f64> = calendar.iter().map(|day| day.value(metric)).filter(|v| *v > 0.0).collect();
    busy.sort_by(f64::total_cmp);
    let cuts: Vec<f64> = [0.2, 0.4, 0.6, 0.8]
        .iter()
        .map(|q| if busy.is_empty() { 0.0 } else { busy[((q * busy.len() as f64).floor() as usize).min(busy.len() - 1)] })
        .collect();
    calendar
        .iter()
        .map(|day| {
            let v = day.value(metric);
            (day.key.clone(), if v <= 0.0 { 0 } else { 1 + cuts.iter().filter(|cut| v > **cut).count() })
        })
        .collect()
}

/// `calendarSummary`: the total, active days and the busiest day's label and value.
pub fn calendar_summary(calendar: &[Day], metric: Metric) -> (f64, usize, Option<(String, f64)>) {
    let mut busiest: Option<&Day> = None;
    for day in calendar {
        if busiest.is_none_or(|b| day.value(metric) > b.value(metric)) {
            busiest = Some(day);
        }
    }
    let total = calendar.iter().map(|day| day.value(metric)).sum();
    let active = calendar.iter().filter(|day| day.value(metric) > 0.0).count();
    (total, active, busiest.filter(|b| b.value(metric) > 0.0).map(|b| (day_label(&b.key, false), b.value(metric))))
}

/// `chatMeta`.
pub fn chat_meta(chat: &Chat, now: f64) -> String {
    if chat.kind == "folder" {
        return chat.detail.clone().unwrap_or_default();
    }
    let day = 24.0 * 3_600_000.0;
    let elapsed = now - chat.last_at;
    let when = if elapsed < day { "Today".to_string() } else { format!("{} d ago", (elapsed / day).floor()) };
    match chat.kind.as_str() {
        "archived" => format!("Archived · {when}"),
        "outside" => format!("Outside Milagre · {when}"),
        _ => when,
    }
}

/// A day key `n` days after `key`.
pub fn day_after(key: &str, n: i64) -> String {
    let Some((y, m, d, _)) = civil(key) else { return key.to_string() };
    let (y, m, d) = civil_from_days(days_from_civil(y, m, d) + n);
    format!("{y:04}-{m:02}-{d:02}")
}
