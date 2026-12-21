//! Today's rows as pure logic (`packages/shared/src/orchestrator-today.mjs`): what needs the owner, what they could
//! hand Angelo, what Angelo is on and what got done today, from the Board's tasks, the PR list, assigned issues and
//! Angelo's Routines.

use serde_json::Value;

use crate::angelo::tasks::Column;
use crate::data::{Millis, PermissionKind};
use crate::logic::prs::list::{ChecksState, Mergeable, PrRow, PrState, ReviewDecision};
use crate::logic::routines::words::clock;
use crate::logic::usage::time::{DAY, MINUTE, Zone, civil_from_days, parse_iso_ms};

const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

pub const RUN_COMMAND: &str = "Run this command?";
pub const SHOWN_COMMAND: usize = 80;
pub const NOTHING_HERE: &str = "Nothing here";

fn local_day(at: Millis, zone: &dyn Zone) -> i64 {
    (at + i64::from(zone.offset_minutes(at)) * MINUTE).div_euclid(DAY)
}

fn same_day(at: Option<Millis>, now: Millis, zone: &dyn Zone) -> bool {
    at.is_some_and(|at| local_day(at, zone) == local_day(now, zone))
}

/// `todayAgo`: "just now", "12 min", "3 h" or "2 d" since `at`.
pub fn today_ago(at: Millis, now: Millis) -> String {
    let minutes = (now - at).div_euclid(MINUTE);
    if minutes < 1 {
        "just now".into()
    } else if minutes < 60 {
        format!("{minutes} min")
    } else if minutes < 24 * 60 {
        format!("{} h", minutes / 60)
    } else {
        format!("{} d", minutes / (24 * 60))
    }
}

/// `nextRunText`: "Next at 09:00", "Next at 09:00 tomorrow" or "Next on Fri 16:00".
pub fn next_run_text(at: Millis, now: Millis, zone: &dyn Zone) -> String {
    let days = local_day(at, zone) - local_day(now, zone);
    let time = clock(at, zone);
    if days <= 0 {
        return format!("Next at {time}");
    }
    if days == 1 {
        return format!("Next at {time} tomorrow");
    }
    let day = local_day(at, zone);
    let day = if days < 7 {
        WEEKDAYS[(day + 4).rem_euclid(7) as usize].to_string()
    } else {
        let (_, month, date) = civil_from_days(day);
        format!("{} {date}", MONTHS[(month - 1) as usize])
    };
    format!("Next on {day} {time}")
}

/// What a Board card is, as Today needs it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Answer,
    Held,
    PickProject,
    Other,
}

/// `todayPlace`: where Today lists a Board card. A task held for Start now needs the owner, though the Board keeps it
/// with the running ones.
pub fn place(waiting_without_start: bool, column: Column, kind: Kind) -> (Column, Kind) {
    if waiting_without_start { (Column::Needs, Kind::Held) } else { (column, kind) }
}

/// What a task's Chat asks: `text` is the row's title; `whole`, on an approval, says it shows everything the owner
/// would allow, so the row can offer Allow.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ask {
    Approval { chat_id: String, request_id: String, text: String, whole: bool },
    Question { chat_id: String, request_id: String, text: String },
}

impl Ask {
    pub fn text(&self) -> &str {
        match self {
            Ask::Approval { text, .. } | Ask::Question { text, .. } => text,
        }
    }
}

fn invisible(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}' | '\u{e0001}' | '\u{e0020}'..='\u{e007f}')
}

fn approval_ask(kind: PermissionKind, title: &str, command: &str) -> (String, bool) {
    let whole = command.trim();
    if kind != PermissionKind::Command || whole.is_empty() || title != RUN_COMMAND {
        return (title.to_string(), false);
    }
    if whole.encode_utf16().count() <= SHOWN_COMMAND && !whole.chars().any(invisible) {
        return (format!("Allow {whole}?"), true);
    }
    let first: String = whole.split('\n').next().unwrap_or_default().chars().take(SHOWN_COMMAND).collect();
    (format!("Allow {}…?", first.trim()), false)
}

/// `todayAsk`: a Board card's pending ask as Today's row needs it; `None` when it asks nothing.
pub fn today_ask(ask: Option<&crate::angelo::queue::Ask>, chat_id: Option<&str>) -> Option<Ask> {
    let (ask, chat_id) = (ask?, chat_id?.to_string());
    Some(match ask {
        crate::angelo::queue::Ask::Approval(request) => {
            let (text, whole) = approval_ask(request.kind, &request.title, request.command.as_deref().unwrap_or_default());
            Ask::Approval { chat_id, request_id: request.request_id.to_string(), text, whole }
        }
        crate::angelo::queue::Ask::Question(request) => {
            let question = request.questions.first().map(|question| question.question.to_string()).filter(|text| !text.is_empty());
            Ask::Question {
                chat_id,
                request_id: request.request_id.to_string(),
                text: question.unwrap_or_else(|| "Answer its question".into()),
            }
        }
    })
}

/// One Angelo task as the Board places it. `since` is when it started waiting or working; `done_at` when it finished.
#[derive(Clone, Debug, PartialEq)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub project: Option<String>,
    pub column: Column,
    pub kind: Kind,
    pub ask: Option<Ask>,
    pub question: Option<String>,
    pub detail: String,
    pub since: Option<Millis>,
    pub done_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Linear {
    pub key: String,
    pub title: String,
    pub url: String,
    pub priority: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Github {
    pub project_path: String,
    pub project_name: String,
    pub number: u64,
    pub title: String,
    pub url: String,
}

/// A Routine as `routines:list` returns it, Angelo's PR watches (`trigger.kind: "pull-request"`, `angelo: true`)
/// included.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Routine {
    pub id: String,
    pub name: String,
    pub trigger_kind: String,
    pub trigger_url: String,
    pub trigger_number: u64,
    pub orchestrator: bool,
    pub enabled: bool,
    pub next_run_at: Option<Millis>,
    pub completed: bool,
    pub angelo: bool,
}

impl Routine {
    pub fn parse(value: &Value) -> Option<Routine> {
        let text = |value: &Value, key: &str| value[key].as_str().unwrap_or_default().to_string();
        Some(Routine {
            id: value["id"].as_str()?.to_string(),
            name: text(value, "name"),
            trigger_kind: text(&value["trigger"], "kind"),
            trigger_url: text(&value["trigger"], "url"),
            trigger_number: value["trigger"]["number"].as_u64().unwrap_or_default(),
            orchestrator: value["target"]["kind"] == "orchestrator",
            enabled: value["enabled"] != false,
            next_run_at: value["nextRunAt"].as_i64().filter(|at| *at != 0),
            completed: value["completedAt"].as_i64().is_some_and(|at| at != 0),
            angelo: value["angelo"] == true,
        })
    }

    fn watching(&self) -> bool {
        self.trigger_kind == "pull-request" && self.angelo && !self.completed && self.enabled
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Linear,
    Github,
}

/// What one action is (`TodayAction`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Allow { chat_id: String, request_id: String, task_id: String },
    Answer { task_id: String },
    OpenTask { label: &'static str, task_id: String },
    Start { task_id: String },
    Merge { url: String, number: u32, cwd: Option<String>, head: String },
    OpenPr { label: &'static str, url: String, number: u32, cwd: Option<String> },
    Give { url: String, prompt: String },
}

impl Action {
    pub fn label(&self) -> &'static str {
        match self {
            Action::Allow { .. } => "Allow",
            Action::Answer { .. } => "Answer",
            Action::OpenTask { label, .. } | Action::OpenPr { label, .. } => label,
            Action::Start { .. } => "Start now",
            Action::Merge { .. } => "Merge",
            Action::Give { .. } => "Give to Angelo",
        }
    }

    /// `todayActionKey`: what one action is, so a button's state never carries over to another action in the same row.
    pub fn key(&self) -> String {
        match self {
            Action::Allow { chat_id, request_id, .. } => format!("allow:{chat_id}:{request_id}"),
            Action::Merge { url, head, .. } => format!("merge:{url}:{head}"),
            Action::Answer { task_id } => format!("answer:{task_id}"),
            Action::OpenTask { task_id, .. } => format!("open-task:{task_id}"),
            Action::Start { task_id } => format!("start:{task_id}"),
            Action::OpenPr { url, .. } => format!("open-pr:{url}"),
            Action::Give { url, .. } => format!("give:{url}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub key: String,
    pub project: Option<String>,
    pub title: String,
    pub meta: String,
    pub tag: Option<&'static str>,
    pub url: Option<String>,
    pub task_id: Option<String>,
    pub source: Option<Source>,
    pub action: Option<Action>,
    /// Scheduled, not running now.
    pub idle: bool,
    pub at: Millis,
    pub project_name: Option<String>,
    pub is_pr: bool,
}

impl Item {
    fn new(key: String, project: Option<String>, title: String, meta: String) -> Item {
        Item {
            key,
            project,
            title,
            meta,
            tag: None,
            url: None,
            task_id: None,
            source: None,
            action: None,
            idle: false,
            at: 0,
            project_name: None,
            is_pr: false,
        }
    }

    pub fn openable(&self) -> bool {
        self.task_id.is_some() || self.url.is_some()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Done {
    pub key: String,
    pub project: Option<String>,
    pub project_name: Option<String>,
    pub is_pr: bool,
    pub title: String,
    pub task_id: Option<String>,
    pub url: Option<String>,
    pub at: Millis,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sections {
    pub needs: Vec<Item>,
    pub queue: Vec<Item>,
    pub working: Vec<Item>,
    pub done: Vec<Done>,
}

/// What Today reads, besides the tasks.
#[derive(Clone, Copy, Default)]
pub struct Sources<'a> {
    pub pull_requests: &'a [PrRow],
    pub linear: &'a [Linear],
    pub github: &'a [Github],
    pub routines: &'a [Routine],
    pub requests: &'a [String],
}

fn plain_title(title: &str) -> &str {
    let letters = title.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(title.len());
    if letters == 0 {
        return title;
    }
    let mut rest = &title[letters..];
    if let Some(after) = rest.strip_prefix('(') {
        match after.find(')') {
            Some(close) => rest = &after[close + 1..],
            None => return title,
        }
    }
    let rest = rest.strip_prefix('!').unwrap_or(rest);
    match rest.strip_prefix(':') {
        Some(after) => after.trim_start(),
        None => title,
    }
}

fn sentence(title: &str) -> String {
    let mut chars = title.chars();
    chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
}

fn pr_title(pr: &PrRow) -> String {
    sentence(plain_title(&pr.title))
}

fn pr_project_path(pr: &PrRow) -> Option<String> {
    pr.projects.first().map(|project| project.path.clone())
}

fn pr_project_name(pr: &PrRow) -> Option<String> {
    pr.projects.first().map(|project| if project.name.is_empty() { pr.repo.clone() } else { project.name.clone() })
}

fn from_pr(item: &mut Item, pr: &PrRow) {
    item.project = pr_project_path(pr);
    item.project_name = pr_project_name(pr);
    item.url = Some(pr.url.clone());
    item.is_pr = true;
}

fn pr_cwd(pr: &PrRow) -> Option<String> {
    pr.projects.first().map(|project| project.cwd.clone())
}

fn open_pr(pr: &PrRow, label: &'static str) -> Action {
    Action::OpenPr { label, url: pr.url.clone(), number: pr.number, cwd: pr_cwd(pr) }
}

fn merge_action(pr: &PrRow) -> Action {
    if pr.head_oid.is_empty() {
        return open_pr(pr, "Open");
    }
    Action::Merge { url: pr.url.clone(), number: pr.number, cwd: pr_cwd(pr), head: pr.head_oid.clone() }
}

/// `pullRequestReady`: nothing is left but the merge, approved or with no review required and the checks passed.
pub fn pull_request_ready(pr: &PrRow) -> bool {
    let reviewed = matches!(pr.review_decision, Some(ReviewDecision::Approved) | None);
    if pr.is_draft || pr.mergeable != Some(Mergeable::Mergeable) || !reviewed {
        return false;
    }
    pr.checks.state == ChecksState::Pass || (pr.checks.state == ChecksState::None && pr.review_decision == Some(ReviewDecision::Approved))
}

fn task_need(task: &Task, now: Millis) -> Item {
    let ago = task.since.map(|since| today_ago(since, now));
    let waiting = ago.as_ref().map_or_else(String::new, |ago| format!(" · {} {ago}", if ago == "just now" { "asked" } else { "waiting" }));
    let mut item = Item::new(format!("task:{}", task.id), task.project.clone(), String::new(), String::new());
    item.task_id = Some(task.id.clone());
    item.at = task.since.unwrap_or(now);
    let id = task.id.clone();
    match &task.ask {
        Some(Ask::Approval { chat_id, request_id, text, whole }) => {
            item.action = Some(if *whole {
                Action::Allow { chat_id: chat_id.clone(), request_id: request_id.clone(), task_id: id }
            } else {
                Action::OpenTask { label: "Review", task_id: id }
            });
            item.title = text.clone();
            item.meta = format!("{}{waiting}", task.title);
        }
        Some(Ask::Question { text, .. }) => {
            item.action = Some(Action::Answer { task_id: id });
            item.title = text.clone();
            item.meta = format!("{}{waiting}", task.title);
        }
        None if task.kind == Kind::Answer => {
            item.action = Some(Action::Answer { task_id: id });
            item.title = task.question.clone().filter(|text| !text.is_empty()).unwrap_or_else(|| task.title.clone());
            item.meta = format!("{}{waiting}", task.title);
        }
        None if task.kind == Kind::Held => {
            item.action = Some(Action::Start { task_id: id });
            item.title = task.title.clone();
            item.meta = format!("Ready to start{}", ago.map_or_else(String::new, |ago| format!(" · {ago}")));
        }
        None if task.kind == Kind::PickProject => {
            item.action = Some(Action::OpenTask { label: "Pick", task_id: id });
            item.title = format!("Pick a Project for “{}”", task.title);
            item.meta = if task.detail.is_empty() { "Angelo isn't sure where it goes".into() } else { task.detail.clone() };
        }
        None => {
            item.action = Some(Action::OpenTask { label: "Open", task_id: id });
            item.title = task.title.clone();
            item.meta = if task.detail.is_empty() { "Waiting for you".into() } else { task.detail.clone() };
        }
    }
    item
}

fn pull_request_need(pr: &PrRow) -> Option<Item> {
    let mut item = Item::new(format!("pr:{}", pr.url), None, pr_title(pr), String::new());
    from_pr(&mut item, pr);
    item.at = parse_iso_ms(&pr.updated_at).unwrap_or(0);
    let number = format!("#{}", pr.number);
    let (meta, action) = if pr.mergeable == Some(Mergeable::Conflicting) {
        (format!("{number} · has conflicts"), open_pr(pr, "Open"))
    } else if pr.review_decision == Some(ReviewDecision::ChangesRequested) {
        (format!("{number} · changes requested"), open_pr(pr, "Open"))
    } else if pr.checks.state == ChecksState::Fail {
        (format!("{number} · checks failing"), open_pr(pr, "Open"))
    } else if pull_request_ready(pr) {
        (format!("{number} · {}", if pr.checks.state == ChecksState::Pass { "checks passed" } else { "approved" }), merge_action(pr))
    } else {
        return None;
    };
    item.meta = meta;
    item.action = Some(action);
    Some(item)
}

/// `given`: whether one of Angelo's requests holds `url` as a link of its own, not the start of a longer one.
fn given(requests: &[String], url: &str) -> bool {
    requests.iter().any(|text| {
        text.split(url).skip(1).any(|after| !after.chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'))
    })
}

fn queue_items(sources: &Sources, reviews: &[&PrRow]) -> Vec<Item> {
    let mut issues: Vec<&Linear> = sources.linear.iter().filter(|issue| !given(sources.requests, &issue.url)).collect();
    issues.sort_by_key(|issue| if issue.priority == 0 { 5 } else { issue.priority });
    let mut items: Vec<Item> = issues
        .into_iter()
        .map(|issue| {
            let mut item = Item::new(format!("linear:{}", issue.url), None, issue.title.clone(), format!("{} · Linear", issue.key));
            item.source = Some(Source::Linear);
            item.project_name = Some(issue.key.split('-').next().unwrap_or_default().to_string());
            item.tag = match issue.priority {
                1 => Some("Urgent"),
                2 => Some("High"),
                _ => None,
            };
            item.url = Some(issue.url.clone());
            item.action = Some(Action::Give {
                url: issue.url.clone(),
                prompt: format!("Work on Linear issue {}: {}\n{}", issue.key, issue.title, issue.url),
            });
            item
        })
        .collect();
    items.extend(sources.github.iter().filter(|issue| !given(sources.requests, &issue.url)).map(|issue| {
        let mut item = Item::new(
            format!("github:{}", issue.url),
            Some(issue.project_path.clone()),
            issue.title.clone(),
            format!("#{} · GitHub", issue.number),
        );
        item.source = Some(Source::Github);
        item.project_name = Some(issue.project_name.clone());
        item.url = Some(issue.url.clone());
        item.action = Some(Action::Give {
            url: issue.url.clone(),
            prompt: format!("In {}, fix GitHub issue #{}: {}\n{}", issue.project_name, issue.number, issue.title, issue.url),
        });
        item
    }));
    items.extend(reviews.iter().map(|pr| {
        let from = pr.author.as_deref().map_or_else(String::new, |login| format!(" · from {login}"));
        let mut item = Item::new(format!("review:{}", pr.url), None, pr_title(pr), format!("#{}{from}", pr.number));
        from_pr(&mut item, pr);
        item.action = Some(open_pr(pr, "Review"));
        item
    }));
    items
}

fn working_items(tasks: &[Task], routines: &[Routine], open: &[&PrRow], now: Millis, zone: &dyn Zone) -> Vec<Item> {
    let mut items: Vec<Item> = tasks
        .iter()
        .filter(|task| task.column == Column::Running)
        .map(|task| {
            let parts: Vec<String> =
                [Some(task.detail.clone()).filter(|detail| !detail.is_empty()), task.since.map(|since| today_ago(since, now))]
                    .into_iter()
                    .flatten()
                    .collect();
            let mut item = Item::new(
                format!("task:{}", task.id),
                task.project.clone(),
                task.title.clone(),
                if parts.is_empty() { "Starting".into() } else { parts.join(" · ") },
            );
            item.task_id = Some(task.id.clone());
            item
        })
        .collect();
    items.extend(routines.iter().filter(|routine| routine.watching()).map(|routine| {
        let pr = open.iter().find(|pr| pr.url == routine.trigger_url);
        let left = match pr {
            Some(pr) if pr.checks.running > 0 => {
                format!("{} {} left", pr.checks.running, if pr.checks.running == 1 { "check" } else { "checks" })
            }
            Some(pr) if pr.review_decision == Some(ReviewDecision::Approved) => "Approved".into(),
            Some(pr) if pull_request_ready(pr) => "Checks passed".into(),
            _ => "Waiting for review".into(),
        };
        let mut item =
            Item::new(format!("watch:{}", routine.id), None, format!("Watching #{} until it merges", routine.trigger_number), left);
        if let Some(pr) = pr {
            from_pr(&mut item, pr);
        }
        item.url = Some(routine.trigger_url.clone());
        item
    }));
    let mut scheduled: Vec<&Routine> = routines
        .iter()
        .filter(|routine| {
            routine.orchestrator
                && routine.trigger_kind != "pull-request"
                && routine.enabled
                && routine.next_run_at.is_some()
                && !routine.completed
        })
        .collect();
    scheduled.sort_by_key(|routine| routine.next_run_at);
    items.extend(scheduled.into_iter().take(1).map(|routine| {
        let mut item = Item::new(
            format!("routine:{}", routine.id),
            None,
            routine.name.clone(),
            next_run_text(routine.next_run_at.unwrap_or(now), now, zone),
        );
        item.idle = true;
        item
    }));
    items
}

fn done_items(tasks: &[Task], merged: &[&PrRow], now: Millis, zone: &dyn Zone) -> Vec<Done> {
    let mut done: Vec<Done> = tasks
        .iter()
        .filter(|task| task.column == Column::Done && same_day(task.done_at, now, zone))
        .map(|task| Done {
            key: format!("task:{}", task.id),
            project: task.project.clone(),
            project_name: None,
            is_pr: false,
            title: task.title.clone(),
            task_id: Some(task.id.clone()),
            url: None,
            at: task.done_at.unwrap_or_default(),
        })
        .collect();
    done.extend(merged.iter().filter(|pr| same_day(parse_iso_ms(&pr.merged_at), now, zone)).map(|pr| Done {
        key: format!("pr:{}", pr.url),
        project: pr_project_path(pr),
        project_name: pr_project_name(pr),
        is_pr: true,
        title: format!("Merged {}, #{}", plain_title(&pr.title), pr.number),
        task_id: None,
        url: Some(pr.url.clone()),
        at: parse_iso_ms(&pr.merged_at).unwrap_or_default(),
    }));
    done.sort_by_key(|entry| std::cmp::Reverse(entry.at));
    done
}

/// `todaySections`: what needs the owner, what they could hand Angelo, what Angelo is on and what got done today.
/// `requests` are Angelo's task requests, so an issue already given to Angelo leaves Your queue. `project` keeps one
/// Project's rows (rows without one drop out).
pub fn sections(tasks: &[Task], sources: &Sources, project: Option<&str>, now: Millis, zone: &dyn Zone) -> Sections {
    let selected: Vec<PrRow> = sources
        .pull_requests
        .iter()
        .map(|pr| {
            let mut pr = pr.clone();
            if let Some(at) = project.and_then(|project| pr.projects.iter().position(|entry| entry.path == project)) {
                pr.projects.swap(0, at);
            }
            pr
        })
        .collect();
    let sources = &Sources { pull_requests: &selected, ..*sources };
    let open: Vec<&PrRow> = sources.pull_requests.iter().filter(|pr| pr.state == PrState::Open && !pr.is_draft).collect();
    let watched: Vec<&str> =
        sources.routines.iter().filter(|routine| routine.watching()).map(|routine| routine.trigger_url.as_str()).collect();
    let mut task_needs: Vec<Item> = tasks.iter().filter(|task| task.column == Column::Needs).map(|task| task_need(task, now)).collect();
    task_needs.sort_by_key(|item| item.at);
    let mut pr_needs: Vec<Item> =
        open.iter().filter(|pr| pr.authored && !watched.contains(&pr.url.as_str())).filter_map(|pr| pull_request_need(pr)).collect();
    pr_needs.sort_by_key(|item| item.at);
    let reviews: Vec<&PrRow> = open.iter().copied().filter(|pr| pr.review_requested && !pr.authored).collect();
    let merged: Vec<&PrRow> =
        sources.pull_requests.iter().filter(|pr| pr.state == PrState::Merged && pr.authored && !pr.merged_at.is_empty()).collect();
    let keep = |path: &Option<String>| project.is_none_or(|project| path.as_deref() == Some(project));
    Sections {
        needs: task_needs.into_iter().chain(pr_needs).filter(|item| keep(&item.project)).collect(),
        queue: queue_items(sources, &reviews).into_iter().filter(|item| keep(&item.project)).collect(),
        working: working_items(tasks, sources.routines, &open, now, zone).into_iter().filter(|item| keep(&item.project)).collect(),
        done: done_items(tasks, &merged, now, zone).into_iter().filter(|entry| keep(&entry.project)).collect(),
    }
}

/// `readTodayLinear`'s reading of one workspace's answer: its open issues, its workspaces' ids and the one it read;
/// `None` when it couldn't be read. A computer without Linear connected has none.
pub fn linear_answer(value: &Value) -> Option<(Vec<Linear>, Vec<String>, String)> {
    let workspace = value["workspace"].as_str().unwrap_or_default().to_string();
    let workspaces = value["workspaces"].as_array().map(Vec::as_slice).unwrap_or_default();
    let ids = workspaces.iter().filter_map(|entry| entry["id"].as_str().map(str::to_string)).collect();
    if value["notConnected"].as_bool() == Some(true) {
        return Some((Vec::new(), ids, workspace));
    }
    let issues = value["issues"].as_array()?;
    let open = issues
        .iter()
        .filter(|issue| !matches!(issue["state"]["type"].as_str(), Some("completed" | "canceled")))
        .filter_map(|issue| {
            Some(Linear {
                key: issue["key"].as_str()?.to_string(),
                title: issue["title"].as_str()?.to_string(),
                url: issue["url"].as_str()?.to_string(),
                priority: issue["priority"].as_u64().unwrap_or_default() as u32,
            })
        })
        .collect();
    Some((open, ids, workspace))
}

/// `todayGithub`: one Project's open GitHub issues assigned to the owner, from `github:issues`.
pub fn github_answer(value: &Value, path: &str, name: Option<&str>) -> Vec<Github> {
    let Some(issues) = value["issues"].as_array() else { return Vec::new() };
    let project_name =
        name.map_or_else(|| path.rsplit('/').next().filter(|last| !last.is_empty()).unwrap_or(path).to_string(), str::to_string);
    issues
        .iter()
        .filter(|issue| issue["state"].as_str().is_none_or(|state| state == "open"))
        .filter_map(|issue| {
            Some(Github {
                project_path: path.to_string(),
                project_name: project_name.clone(),
                number: issue["number"].as_u64()?,
                title: issue["title"].as_str()?.to_string(),
                url: issue["url"].as_str()?.to_string(),
            })
        })
        .collect()
}

/// How a row opens (`todayDestination`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Destination {
    Task(String),
    External(String),
    PullRequest(String),
    Browser(String),
}

fn web(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// `todayDestination`: a task opens its Chat; a link opens on GitHub when asked, else a PR in the PR page and any
/// other link in a browser.
pub fn destination(task_id: Option<&str>, url: Option<&str>, is_pr: bool, open_on_github: bool) -> Option<Destination> {
    if let Some(id) = task_id {
        return Some(Destination::Task(id.to_string()));
    }
    let url = url.filter(|url| web(url))?;
    if open_on_github && url.to_ascii_lowercase().starts_with("https://github.com/") {
        return Some(Destination::External(url.to_string()));
    }
    Some(if is_pr { Destination::PullRequest(url.to_string()) } else { Destination::Browser(url.to_string()) })
}

pub const EMPTY_NEEDS: &str = "You\u{2019}re all caught up";
pub const EMPTY_QUEUE: &str = "No issues or reviews waiting";
pub const EMPTY_WORKING: &str = "No tasks in progress";
pub const EMPTY_DONE: &str = "Nothing finished yet";
pub const UNAVAILABLE: &str = "Temporarily unavailable";
pub const CLEAR_TITLE: &str = "You\u{2019}re all caught up";
pub const CLEAR_DETAIL: &str = "Tasks, issues and reviews appear here.";

/// Which of the four sections still wait for a read, or couldn't be read.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Flags {
    pub needs: bool,
    pub queue: bool,
    pub working: bool,
    pub done: bool,
}

/// `todayLoading`.
pub fn section_flags(pull_requests: bool, github: bool, linear: bool, routines: bool, open_only: bool) -> Flags {
    Flags {
        needs: pull_requests || routines,
        queue: pull_requests || github || linear,
        working: pull_requests || routines,
        done: pull_requests && !open_only,
    }
}

/// `todayIsClear`: nothing in any section, and nothing loading or unavailable.
pub fn is_clear(sections: &Sections, loading: Flags, unavailable: Flags) -> bool {
    sections.needs.is_empty()
        && sections.queue.is_empty()
        && sections.working.is_empty()
        && sections.done.is_empty()
        && loading == Flags::default()
        && unavailable == Flags::default()
}

/// One of the two bars above the sections: its label, its count (`None` when unreadable) and its width in percent.
#[derive(Clone, Debug, PartialEq)]
pub struct Bar {
    pub label: &'static str,
    pub count: Option<usize>,
    pub percent: f32,
}

/// `todayActivity`: PRs merged today, and the open Linear issues unless a Project is picked.
pub fn activity(
    done: &[Done],
    linear: Option<usize>,
    pull_requests_unavailable: bool,
    open_only: bool,
    linear_unavailable: bool,
) -> Vec<Bar> {
    let merged = (!pull_requests_unavailable || open_only).then(|| done.iter().filter(|item| item.is_pr).count());
    let open = if linear_unavailable { None } else { linear };
    let max = merged.unwrap_or(0).max(open.unwrap_or(0)).max(1);
    let bar = |label, count: Option<usize>| Bar { label, count, percent: 100.0 * count.unwrap_or(0) as f32 / max as f32 };
    let mut bars = vec![bar("My PRs merged today", merged)];
    if linear.is_some() {
        bars.push(bar("Open Linear issues", open));
    }
    bars
}
