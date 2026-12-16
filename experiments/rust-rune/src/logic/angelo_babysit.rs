//! What Angelo is doing with the PR a sidebar Chat opened (`babysit:status`), after
//! `packages/shared/src/angelo-babysit.mjs`: the tray's row, its groups of passes, its foot and the watch action.

use serde_json::Value;

use crate::logic::usage::time::{SystemZone, local_time};

/// `AngeloBabysitState`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum State {
    Asking,
    NeedsYou,
    Held,
    Ready,
    Ended,
    Paused,
    Working,
    #[default]
    Waiting,
    Merged,
    Closed,
}

impl State {
    fn parse(text: &str) -> State {
        match text {
            "asking" => State::Asking,
            "needs-you" => State::NeedsYou,
            "held" => State::Held,
            "ready" => State::Ready,
            "ended" => State::Ended,
            "paused" => State::Paused,
            "working" => State::Working,
            "merged" => State::Merged,
            "closed" => State::Closed,
            _ => State::Waiting,
        }
    }
}

/// One thing a pass did.
#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    /// `fixed`, `answered` or `left`.
    pub kind: String,
    pub text: String,
    pub sha: Option<String>,
    pub at: i64,
}

/// One question Angelo waits on, with its options.
#[derive(Clone, Debug, PartialEq)]
pub struct Question {
    pub id: String,
    pub header: String,
    pub question: String,
    pub multi: bool,
    pub options: Vec<(String, String)>,
}

/// What Angelo waits for.
#[derive(Clone, Debug, PartialEq)]
pub enum Attention {
    Question { request_id: String, questions: Vec<Question> },
    Approval { request_id: String, title: String, detail: Option<String> },
}

impl Attention {
    pub fn request_id(&self) -> &str {
        match self {
            Attention::Question { request_id, .. } | Attention::Approval { request_id, .. } => request_id,
        }
    }
}

/// `AngeloBabysitStatus`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Status {
    pub routine_id: String,
    pub number: u64,
    pub repo: String,
    pub head: Option<String>,
    pub state: State,
    pub paused: bool,
    pub runner_chat_id: Option<String>,
    pub since: i64,
    pub ended_at: Option<i64>,
    pub stop_reason: Option<String>,
    pub level: u64,
    pub take_over: String,
    pub memory: bool,
    pub passes: u64,
    pub quiet: Vec<i64>,
    pub working: Option<(Option<String>, Option<String>)>,
    pub latest: Option<String>,
    pub attention: Option<Attention>,
    pub checks_total: Option<u64>,
    pub approved: bool,
    pub items: Vec<Item>,
}

impl Status {
    /// The status the host answered, `None` for the null it sends when no watch is on.
    pub fn decode(raw: &Value) -> Option<Status> {
        let text = |value: &Value, name: &str| value.get(name).and_then(Value::as_str).map(str::to_owned);
        let number = |value: &Value, name: &str| value.get(name).and_then(Value::as_i64);
        let pr = raw.get("pr")?;
        let attention = raw.get("attention").filter(|a| !a.is_null()).and_then(|a| {
            let request_id = text(a, "requestId")?;
            Some(match a.get("kind")?.as_str()? {
                "question" => Attention::Question {
                    request_id,
                    questions: a
                        .get("questions")?
                        .as_array()?
                        .iter()
                        .map(|q| Question {
                            id: text(q, "id").unwrap_or_default(),
                            header: text(q, "header").unwrap_or_default(),
                            question: text(q, "question").unwrap_or_default(),
                            multi: q.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
                            options: q
                                .get("options")
                                .and_then(Value::as_array)
                                .map(|all| {
                                    all.iter()
                                        .map(|o| (text(o, "label").unwrap_or_default(), text(o, "description").unwrap_or_default()))
                                        .collect()
                                })
                                .unwrap_or_default(),
                        })
                        .collect(),
                },
                _ => Attention::Approval {
                    request_id,
                    title: text(a, "title").unwrap_or_default(),
                    detail: text(a, "detail").filter(|d| !d.is_empty()),
                },
            })
        });
        Some(Status {
            routine_id: text(raw, "routineId")?,
            number: pr.get("number")?.as_u64()?,
            repo: text(pr, "repo").unwrap_or_default(),
            head: text(pr, "head"),
            state: State::parse(raw.get("state").and_then(Value::as_str).unwrap_or_default()),
            paused: raw.get("paused").and_then(Value::as_bool).unwrap_or(false),
            runner_chat_id: text(raw, "runnerChatId"),
            since: number(raw, "since").unwrap_or(0),
            ended_at: number(raw, "endedAt"),
            stop_reason: text(raw, "stopReason"),
            level: raw.get("level").and_then(Value::as_u64).unwrap_or(0),
            take_over: text(raw, "takeOver").unwrap_or_else(|| "idle".into()),
            memory: raw.get("memory").and_then(Value::as_bool).unwrap_or(false),
            passes: raw.get("passes").and_then(Value::as_u64).unwrap_or(0),
            quiet: raw.get("quiet").and_then(Value::as_array).map(|all| all.iter().filter_map(Value::as_i64).collect()).unwrap_or_default(),
            working: raw.get("working").filter(|w| !w.is_null()).map(|w| (text(w, "summary"), text(w, "title"))),
            latest: text(raw, "latest"),
            attention,
            checks_total: raw.get("checks").and_then(|c| c.get("total")).and_then(Value::as_u64),
            approved: raw.get("approved").and_then(Value::as_bool).unwrap_or(false),
            items: raw
                .get("items")
                .and_then(Value::as_array)
                .map(|all| {
                    all.iter()
                        .map(|item| Item {
                            kind: text(item, "kind").unwrap_or_default(),
                            text: text(item, "text").unwrap_or_default(),
                            sha: text(item, "sha"),
                            at: number(item, "at").unwrap_or(0),
                        })
                        .collect()
                })
                .unwrap_or_default(),
        })
    }

    pub fn pr(&self) -> String {
        format!("#{}", self.number)
    }

    /// The Merge button's arguments (`babysitMergeTarget`).
    pub fn merge_target(&self) -> Value {
        serde_json::json!({ "routineId": self.routine_id, "repo": self.repo, "number": self.number, "head": self.head })
    }
}

/// What the watch's own button does (`babysitWatchAction`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchAction {
    Dismiss,
    Stop,
    Pause,
    Resume,
}

pub fn watch_action(status: &Status) -> WatchAction {
    match status.state {
        State::Merged | State::Closed | State::Ended => WatchAction::Dismiss,
        _ if status.ended_at.is_some() => WatchAction::Stop,
        _ if status.paused || status.state == State::Paused => WatchAction::Resume,
        State::Asking | State::Ready => WatchAction::Stop,
        _ => WatchAction::Pause,
    }
}

fn plural(count: u64, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

/// `babysitTally`: "2 fixes, 1 reply".
pub fn tally(items: &[Item]) -> Option<String> {
    let count = |kind: &str| items.iter().filter(|item| item.kind == kind).count() as u64;
    let (fixes, replies) = (count("fixed"), count("answered"));
    let parts: Vec<String> = [(fixes, "fix", "fixes"), (replies, "reply", "replies")]
        .into_iter()
        .filter(|(n, ..)| *n > 0)
        .map(|(n, one, many)| plural(n, one, many))
        .collect();
    (!parts.is_empty()).then(|| parts.join(", "))
}

/// A group of passes in the open tray.
#[derive(Clone, Debug, PartialEq)]
pub struct Group {
    /// `fixed`, `answered`, `left` or `quiet`.
    pub kind: &'static str,
    pub label: &'static str,
    pub items: Vec<Item>,
    pub times: Option<Vec<i64>>,
}

/// `babysitGroups`: fixes, answered threads, things left alone, then quiet passes.
pub fn groups(status: &Status) -> Vec<Group> {
    let mut groups: Vec<Group> = [("fixed", "Fixed and pushed"), ("answered", "Review threads answered"), ("left", "Left alone")]
        .into_iter()
        .map(|(kind, label)| Group {
            kind,
            label,
            items: status.items.iter().filter(|item| item.kind == kind).cloned().collect(),
            times: None,
        })
        .filter(|group| !group.items.is_empty())
        .collect();
    if !status.quiet.is_empty() {
        groups.push(Group { kind: "quiet", label: "Passes with nothing to do", items: Vec::new(), times: Some(status.quiet.clone()) });
    }
    groups
}

/// The collapsed row's badge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Badge {
    NeedsYou,
    Ready,
    Merged,
    Closed,
    Paused,
}

impl Badge {
    pub fn label(self) -> &'static str {
        match self {
            Badge::NeedsYou => "Needs you",
            Badge::Ready => "Ready",
            Badge::Merged => "Merged",
            Badge::Closed => "Closed",
            Badge::Paused => "Paused",
        }
    }
}

/// The collapsed row after "Angelo ·".
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub badge: Option<Badge>,
    pub text: String,
    pub tally: Option<String>,
    pub detail: Option<String>,
}

fn first_line(text: Option<&str>) -> Option<String> {
    text?.lines().map(str::trim).find(|line| !line.is_empty()).map(str::to_owned)
}

/// `babysitRow`.
pub fn row(status: &Status) -> Row {
    let pr = status.pr();
    let plain = |text: String| Row { badge: None, text, tally: None, detail: None };
    let badged = |badge, text: String| Row { badge: Some(badge), text, tally: None, detail: None };
    match status.state {
        State::NeedsYou => badged(
            Badge::NeedsYou,
            match &status.attention {
                Some(Attention::Question { questions, .. }) => questions.first().map(|q| q.question.clone()).unwrap_or_default(),
                Some(Attention::Approval { title, .. }) => title.clone(),
                None => "Angelo is waiting for you".into(),
            },
        ),
        State::Ready => Row { tally: tally(&status.items), ..badged(Badge::Ready, format!("{pr} can merge")) },
        State::Merged => badged(Badge::Merged, format!("{pr} · stopped watching")),
        State::Closed => badged(Badge::Closed, format!("{pr} closed without merging")),
        State::Paused => badged(Badge::Paused, format!("Babysitting {pr} is paused")),
        State::Held => plain(format!("Handed {pr} back to this Chat until your turn ends")),
        State::Asking => plain(format!("Babysit {pr} for you?")),
        State::Ended => plain(format!("Stopped babysitting {pr}")),
        State::Working => {
            let (summary, title) = status.working.clone().unwrap_or_default();
            Row {
                detail: Some(title.or_else(|| first_line(summary.as_deref())).unwrap_or_else(|| "working on it".into())),
                ..plain(format!("Babysitting {pr}"))
            }
        }
        State::Waiting => Row {
            detail: Some(status.latest.clone().unwrap_or_else(|| "watching for changes".into())),
            ..plain(format!("Babysitting {pr}"))
        },
    }
}

/// `babysitClock`: the time of day in the computer's zone, as 24-hour "14:05".
pub fn clock(at: i64) -> String {
    let local = local_time(at, &SystemZone);
    format!("{:02}:{:02}", local.hour, local.minute)
}

/// `babysitFoot`: the line at the foot of the open tray.
pub fn foot(status: &Status) -> String {
    let passes = plural(status.passes, "pass", "passes");
    if status.paused || status.state == State::Paused {
        return format!("Paused · {passes}");
    }
    if status.state == State::NeedsYou {
        return format!("Waiting on you · {passes}");
    }
    if matches!(status.state, State::Merged | State::Closed | State::Ended) {
        return format!("Watched since {} · {passes}", clock(status.since));
    }
    let hold = if status.take_over == "now" { "" } else { " · sending here holds its next pass" };
    format!("Watching since {} · {passes}{hold}", clock(status.since))
}

#[cfg(test)]
mod tests;
