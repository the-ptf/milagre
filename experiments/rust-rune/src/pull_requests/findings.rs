//! The review agent's findings on the Pull requests page (`lib/review-agent.ts`, `ReviewFindings.tsx`,
//! `@milagre/shared/pr-review`): while the review agent is on, each computer that is on answers `pr-reviews:counts`
//! (open findings by severity per PR URL, with when it reviewed), read when the page opens and on every
//! `pr-reviews:changed`. The latest review of a PR names the computer that keeps its report; the panel reads it with
//! `pr-reviews:read [url]`, and Fix in Chat (`pr-reviews:fix`), Dismiss and Restore finding (`pr-reviews:set-status`)
//! answer the report as it is after.

use std::collections::{BTreeMap, HashMap};

use rune::{Color, El, Tx, col, row, text};
use serde_json::{Value, json};

use crate::app::State;
use crate::icons;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::panel::changes::kit::{ic, ui};

/// The channel that moves when a computer's reviews change (its own, or a paired computer's through
/// `computers:event`).
pub const CHANGED: &str = "pr-reviews:changed";

/// `ReviewCounts` with `reviewedAt`, and the computer that keeps the report.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Counts {
    pub open: u32,
    pub high: u32,
    pub medium: u32,
    pub low: u32,
    pub reviewed_at: f64,
    pub source: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    High,
    Medium,
    Low,
}

impl Severity {
    fn read(value: &Value) -> Option<Severity> {
        Some(match value.as_str()? {
            "high" => Severity::High,
            "medium" => Severity::Medium,
            "low" => Severity::Low,
            _ => return None,
        })
    }

    pub fn id(self) -> &'static str {
        match self {
            Severity::High => "high",
            Severity::Medium => "medium",
            Severity::Low => "low",
        }
    }
}

/// `ReviewFindingStatus`: `sent` went to a Chat to fix, `dismissed` the user set aside.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Open,
    Sent,
    Dismissed,
}

impl Status {
    pub fn id(self) -> &'static str {
        match self {
            Status::Open => "open",
            Status::Sent => "sent",
            Status::Dismissed => "dismissed",
        }
    }
}

/// `ReviewFinding`.
#[derive(Clone, Debug, PartialEq)]
pub struct Finding {
    pub id: String,
    pub path: String,
    pub line: Option<u64>,
    pub severity: Severity,
    pub title: String,
    pub body: String,
    pub suggestion: Option<String>,
    pub status: Status,
}

/// `PrReview`: the latest report on a PR.
#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    pub url: String,
    pub summary: String,
    pub findings: Vec<Finding>,
}

/// The panel's report: the PR it was read for, from which computer, and the last action's failure.
#[derive(Clone, Debug, Default)]
pub struct Shown {
    pub url: String,
    pub source: String,
    pub report: Option<Report>,
    pub open: bool,
    pub error: Option<String>,
}

fn finding(value: &Value) -> Option<Finding> {
    let status = match value["status"].as_str() {
        Some("sent") => Status::Sent,
        Some("dismissed") => Status::Dismissed,
        _ => Status::Open,
    };
    let words = |key: &str| value[key].as_str().unwrap_or_default().to_owned();
    Some(Finding {
        id: value["id"].as_str()?.to_owned(),
        path: words("path"),
        line: value["line"].as_u64().filter(|line| *line > 0),
        severity: Severity::read(&value["severity"])?,
        title: words("title"),
        body: words("body"),
        suggestion: value["suggestion"].as_str().filter(|text| !text.is_empty()).map(str::to_owned),
        status,
    })
}

/// A `PrReview` as the host answers it; `null` (no report) is `None`.
pub fn report(value: &Value) -> Option<Report> {
    Some(Report {
        url: value["url"].as_str()?.to_owned(),
        summary: value["summary"].as_str().unwrap_or_default().to_owned(),
        findings: value["findings"].as_array().into_iter().flatten().filter_map(finding).collect(),
    })
}

/// `reviewCounts`: the findings not dismissed, by severity.
pub fn counts(report: &Report) -> Counts {
    let mut counts = Counts::default();
    for finding in report.findings.iter().filter(|finding| finding.status != Status::Dismissed) {
        counts.open += 1;
        match finding.severity {
            Severity::High => counts.high += 1,
            Severity::Medium => counts.medium += 1,
            Severity::Low => counts.low += 1,
        }
    }
    counts
}

/// One computer's `pr-reviews:counts` answer, by PR URL.
pub fn read_counts(value: &Value, source: &str) -> BTreeMap<String, Counts> {
    let entries = value.as_object().into_iter().flatten();
    entries
        .map(|(url, count)| {
            let number = |key: &str| count[key].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
            let counts = Counts {
                open: number("open"),
                high: number("high"),
                medium: number("medium"),
                low: number("low"),
                reviewed_at: count["reviewedAt"].as_f64().unwrap_or(0.0),
                source: source.to_owned(),
            };
            (url.clone(), counts)
        })
        .collect()
}

/// `latestReviewSources`: each PR's latest review over every computer's counts.
pub fn latest<'a>(computers: impl IntoIterator<Item = &'a BTreeMap<String, Counts>>) -> HashMap<String, Counts> {
    let mut result: HashMap<String, Counts> = HashMap::new();
    for counts in computers {
        for (url, count) in counts {
            if result.get(url).is_none_or(|held| count.reviewed_at > held.reviewed_at) {
                result.insert(url.clone(), count.clone());
            }
        }
    }
    result
}

/// `findingsLabel`.
pub fn label(count: u32) -> String {
    match count {
        0 => "No findings".into(),
        1 => "1 finding".into(),
        n => format!("{n} findings"),
    }
}

fn slot(computer: &str) -> String {
    format!("pull-requests/findings/{computer}")
}

const REPORT: &str = "pull-requests/report";

impl State {
    /// Every computer's counts again, while the review agent is on.
    pub fn pull_requests_read_findings(&mut self) {
        if !self.pull_requests.report {
            return;
        }
        for (computer, away) in self.pull_request_computers() {
            if away {
                continue;
            }
            let id = computer.clone();
            self.settings_request(slot(&computer), &computer, "pr-reviews:counts", json!([]), move |s, answer| match answer {
                Ok(value) => {
                    s.pull_requests.findings.insert(id.clone(), read_counts(&value, &id));
                    let selected = s.pull_requests.selected.clone();
                    if selected.is_some() && s.pull_requests.report_shown.url.as_str() != selected.as_deref().unwrap_or_default() {
                        s.pull_request_read_report();
                    }
                }
                Err(_) => {
                    s.pull_requests.findings.remove(&id);
                }
            });
        }
    }

    /// Each PR's latest review, by URL.
    pub fn pull_requests_findings(&self) -> HashMap<String, Counts> {
        if !self.pull_requests.report {
            return HashMap::new();
        }
        latest(self.pull_requests.findings.values())
    }

    /// The report of the PR in the panel, from the computer whose review is the latest; nothing when none has one.
    pub fn pull_request_read_report(&mut self) {
        let url = self.pull_requests.selected.clone().unwrap_or_default();
        let source = self.pull_requests_findings().get(&url).map(|counts| counts.source.clone());
        let Some(source) = source.filter(|_| !url.is_empty()) else {
            self.pull_requests.report_shown = Shown::default();
            return;
        };
        let shown = &mut self.pull_requests.report_shown;
        if shown.url != url || shown.source != source {
            *shown = Shown { url: url.clone(), source: source.clone(), ..Shown::default() };
        }
        self.settings_request(REPORT, &source, "pr-reviews:read", json!([url]), move |s, answer| {
            let shown = &mut s.pull_requests.report_shown;
            if shown.url == url {
                shown.report = answer.ok().as_ref().and_then(report);
            }
        });
    }

    /// Fix in Chat, Dismiss or Restore finding on the panel's report.
    pub fn pull_request_finding(&mut self, id: &str, action: Status) {
        let shown = &mut self.pull_requests.report_shown;
        shown.error = None;
        let (url, source) = (shown.url.clone(), shown.source.clone());
        let (method, args) = match action {
            Status::Sent => ("pr-reviews:fix", json!([{ "url": url, "id": id }])),
            status => ("pr-reviews:set-status", json!([{ "url": url, "ids": [id], "status": status.id() }])),
        };
        self.settings_request(format!("{REPORT}/act"), &source, method, args, move |s, answer| {
            let shown = &mut s.pull_requests.report_shown;
            if shown.url != url {
                return;
            }
            match answer {
                Ok(value) => shown.report = report(&value).or(shown.report.take()),
                Err(error) => shown.error = Some(error.to_string()),
            }
        });
    }
}

/// The page's part of `AppSpec::poll`: a review that changed on any computer reads the counts and the open report
/// again.
pub fn follow(s: &mut State) -> bool {
    let version = s.source.topic(CHANGED);
    if std::mem::replace(&mut s.pull_requests.reviews_seen, version) == version || !s.pull_requests.report {
        return false;
    }
    s.pull_requests_read_findings();
    if s.pull_requests.selected.is_some() {
        s.pull_request_read_report();
    }
    true
}

fn link(key: String, label: &str, busy: bool, press: impl Fn(&mut State) + 'static) -> Button {
    Button::new(key, label).variant(Variant::Link).size(Size::Xs).disabled(busy).on_press(move |s: &mut State, _: &mut Tx| press(s))
}

fn severity_color(look: Look, severity: Severity) -> Color {
    if severity == Severity::High { look.t.red_ink } else { look.t.ink2 }
}

fn finding_view(look: Look, finding: &Finding, busy: bool) -> El {
    let t = look.t;
    let small = |words: String, color: Color| text(words).font(ui(look, TEXT_12, REGULAR)).color(color).w_full().wrap();
    let at = match finding.line {
        Some(line) => format!("{}:{line}", finding.path),
        None => finding.path.clone(),
    };
    let key = |part: &str| format!("pull-requests/finding/{}/{part}", finding.id);
    let place = row()
        .w_full()
        .child(text(finding.severity.id()).font(ui(look, TEXT_12, REGULAR)).color(severity_color(look, finding.severity)).nowrap())
        .child(text(format!(" · {at}")).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).truncate().shrink());
    let mut card = col()
        .key(format!("pull-requests/finding/{}", finding.id))
        .w_full()
        .py(8.0)
        .gap(4.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(place)
        .child(text(finding.title.clone()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).w_full().wrap());
    let id = finding.id.clone();
    if finding.status == Status::Dismissed {
        let restore = link(key("restore"), "Restore finding", busy, move |s| s.pull_request_finding(&id, Status::Open));
        return card.child(restore.build(look));
    }
    if !finding.body.is_empty() {
        card = card.child(small(finding.body.clone(), t.ink2));
    }
    if let Some(suggestion) = &finding.suggestion {
        card = card.child(small(suggestion.clone(), t.ink2));
    }
    let mut actions = row().gap(8.0).center_y();
    actions = if finding.status == Status::Open {
        let fix = id.clone();
        actions.child(link(key("fix"), "Fix in Chat", busy, move |s| s.pull_request_finding(&fix, Status::Sent)).build(look))
    } else {
        actions.child(text("Sent for a fix").font(ui(look, TEXT_12, REGULAR)).color(t.ink3).nowrap())
    };
    let dismiss = link(key("dismiss"), "Dismiss", busy, move |s| s.pull_request_finding(&id, Status::Dismissed));
    card.child(actions.child(dismiss.build(look)))
}

/// `ReviewFindings`: "Review findings · n findings", which opens the summary and each finding with its actions.
pub fn view(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let shown = &s.pull_requests.report_shown;
    let report = shown.report.as_ref().filter(|report| Some(&report.url) == s.pull_requests.selected.as_ref())?;
    let busy = s.settings_loading(&format!("{REPORT}/act"));
    let open = shown.open;
    let summary = row()
        .key("pull-requests/findings/toggle")
        .w_full()
        .gap(4.0)
        .center_y()
        .role("button")
        .label("Review findings")
        .expanded(open)
        .on_press(|s: &mut State| s.pull_requests.report_shown.open = !s.pull_requests.report_shown.open)
        .child(ic(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, 12.0, t.ink3))
        .child(text(format!("Review findings · {}", label(counts(report).open))).font(ui(look, TEXT_12, MEDIUM)).color(t.ink));
    let mut section = col().key("pull-requests/findings").w_full().px(16.0).py(8.0).gap(4.0).child(summary);
    if !open {
        return Some(section);
    }
    if !report.summary.is_empty() {
        section = section.child(text(report.summary.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).w_full().wrap().py(4.0));
    }
    for finding in &report.findings {
        section = section.child(finding_view(look, finding, busy));
    }
    if let Some(error) = &shown.error {
        section = section.child(text(error.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.red_ink).role("alert").w_full().wrap());
    }
    Some(section)
}
