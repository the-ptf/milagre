//! The words of a reply's activity: the fold's one-line summary, a step's title and source, and durations. Sources:
//! `activitySummary`, `formatDuration`, `creditsText` and `titleSpans` in `packages/shared/src/reply-parts.ts`;
//! `stepDisplayTitle`, `stepSource`, `activitySources`, `formatStepDuration`, `stepDuration`, `activityDuration`
//! and `stepSections` in `packages/shared/src/tool-activity.mjs`; `subagentsStarted` in `subagent-identity.ts`;
//! `formatElapsed` in `display-clock.ts`.

use std::collections::BTreeSet;

use crate::data::{ChatStep, Millis, StepKind, StepStatus};

fn count(n: usize, one: &str, many: &str) -> String {
    if n == 1 { one.to_owned() } else { many.replace('#', &n.to_string()) }
}

fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map(|first| first.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default()
}

/// `formatDuration`: whole seconds under a minute ("13s"), then minutes and seconds ("2m 14s"); never 0s.
pub fn format_duration(ms: f64) -> String {
    let seconds = (ms / 1000.0).round().max(1.0) as u64;
    if seconds < 60 { format!("{seconds}s") } else { format!("{}m {}s", seconds / 60, seconds % 60) }
}

/// `formatElapsed`: the running turn's clock, "42s", "3m 07s", "1h 02m 09s".
pub fn format_elapsed(ms: i64) -> String {
    let seconds = ms.max(0) / 1000;
    if seconds < 60 {
        return format!("{seconds}s");
    }
    let minutes = seconds / 60;
    if minutes < 60 {
        return format!("{minutes}m {:02}s", seconds % 60);
    }
    format!("{}h {:02}m {:02}s", minutes / 60, minutes % 60, seconds % 60)
}

/// `creditsText`: what a turn cost, "0.04 credits", "1 credit", "<0.01 credits".
pub fn credits_text(credits: f64) -> String {
    if credits > 0.0 && credits < 0.01 {
        return "<0.01 credits".into();
    }
    let rounded = (credits * 100.0).round() / 100.0;
    if (rounded - 1.0).abs() < f64::EPSILON { "1 credit".into() } else { format!("{rounded} credits") }
}

/// `subagentsStarted`: how many subagents a tool call launched.
pub fn subagents_started(step: &ChatStep) -> usize {
    if step.status == StepStatus::Failed {
        return 0;
    }
    if step.source_server.as_deref() == Some("milagre") {
        return usize::from(step.source_name.as_deref() == Some("create_advisor"));
    }
    let title = step.title.as_ref();
    if let Some(rest) = title.strip_prefix("Started ") {
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        if !digits.is_empty() && rest[digits.len()..].starts_with(" subagent") {
            return digits.parse().unwrap_or(0);
        }
    }
    usize::from(["Ran an agent", "Started an agent", "Started a subagent"].iter().any(|lead| title.starts_with(lead)))
}

/// `activitySummary`: "Thought for 13s · read 8 files · ran 2 commands", and how many steps failed. Setup steps
/// don't count; reads and edits count distinct titles.
pub fn activity_summary(all: &[ChatStep], credits: Option<f64>) -> (String, usize) {
    let steps: Vec<&ChatStep> = all.iter().filter(|step| step.kind != Some(StepKind::Setup)).collect();
    let of = |kind: StepKind| steps.iter().filter(move |step| step.kind == Some(kind)).copied().collect::<Vec<_>>();
    let files = |kind: StepKind| of(kind).iter().map(|step| step.title.clone()).collect::<BTreeSet<_>>().len();
    let other: Vec<usize> = of(StepKind::Other).into_iter().map(subagents_started).collect();
    let launches: usize = other.iter().sum();
    let tools = other.iter().filter(|started| **started == 0).count();
    let thinking = of(StepKind::Thinking);
    let thinking_ms: u64 = thinking.iter().map(|step| step.duration_ms.unwrap_or(0)).sum();
    let parts = [
        match (thinking.is_empty(), thinking_ms) {
            (true, _) => String::new(),
            (false, 0) => "thought".into(),
            (false, ms) => format!("thought for {}", format_duration(ms as f64)),
        },
        match files(StepKind::Read) {
            0 => String::new(),
            n => count(n, "read 1 file", "read # files"),
        },
        match of(StepKind::Search).len() {
            0 => String::new(),
            n => count(n, "searched once", "searched # times"),
        },
        match files(StepKind::Edit) {
            0 => String::new(),
            n => count(n, "edited 1 file", "edited # files"),
        },
        match of(StepKind::Shell).len() {
            0 => String::new(),
            n => count(n, "ran 1 command", "ran # commands"),
        },
        match launches {
            0 => String::new(),
            n => count(n, "started 1 subagent", "started # subagents"),
        },
        match tools {
            0 => String::new(),
            n => count(n, "used 1 tool", "used # tools"),
        },
        credits.filter(|c| c.is_finite()).map(credits_text).unwrap_or_default(),
    ];
    let text = parts.iter().filter(|part| !part.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
    (capitalized(&text), steps.iter().filter(|step| step.status == StepStatus::Failed).count())
}

/// `titleSpans`: a step title split on backticks, each part with whether it is code.
pub fn title_spans(title: &str) -> Vec<(String, bool)> {
    title.split('`').enumerate().filter(|(_, part)| !part.is_empty()).map(|(i, part)| (part.to_owned(), i % 2 == 1)).collect()
}

/// `stepSource`: where a step came from, for its icon and the fold's marks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    pub id: String,
    pub label: String,
    pub kind: Option<StepKind>,
    pub linear: bool,
    pub milagre: bool,
}

fn titled_server(title: &str) -> Option<&str> {
    let rest = title.strip_prefix("Used `")?;
    let (_, after) = rest.split_once('`')?;
    let server = after.strip_prefix(" from ")?;
    (!server.is_empty() && server.chars().all(|c| c.is_alphanumeric() || " _.:-".contains(c))).then_some(server)
}

fn is_linear(server: &str) -> bool {
    let lower = server.to_lowercase();
    lower.split(|c: char| c == '_' || c == '-' || c.is_whitespace()).any(|word| word == "linear")
}

/// `stepSource`.
pub fn step_source(step: &ChatStep) -> Source {
    let server = step.source_server.as_deref().or_else(|| titled_server(&step.title));
    if server == Some("milagre") {
        return Source { id: "server:milagre".into(), label: "Milagre".into(), kind: Some(StepKind::Other), linear: false, milagre: true };
    }
    if let Some(server) = server {
        let linear = is_linear(server);
        let label = if linear { "Linear".into() } else { server.to_owned() };
        return Source { id: format!("server:{}", server.to_lowercase()), label, kind: Some(StepKind::Other), linear, milagre: false };
    }
    let label = match step.kind {
        Some(StepKind::Shell) => "Shell",
        Some(StepKind::Setup) => "Setup",
        Some(StepKind::Read) => "Read files",
        Some(StepKind::Edit) => "Edit files",
        Some(StepKind::Search) => "Search",
        Some(StepKind::Thinking) => "Thoughts",
        Some(StepKind::Image) => "Images",
        Some(StepKind::Artifact) => "Designs",
        _ => "Tool",
    };
    Source { id: format!("{:?}", step.kind), label: label.into(), kind: step.kind, linear: false, milagre: false }
}

const SUMMARY_ORDER: [StepKind; 8] = [
    StepKind::Thinking,
    StepKind::Read,
    StepKind::Search,
    StepKind::Edit,
    StepKind::Shell,
    StepKind::Other,
    StepKind::Image,
    StepKind::Artifact,
];

/// `ActivitySources`: the fold's marks, one per source, in the summary's order, at most four.
pub fn activity_sources(steps: &[ChatStep]) -> Vec<Source> {
    let mut sources: Vec<Source> = Vec::new();
    for step in steps.iter().filter(|step| step.kind != Some(StepKind::Setup)) {
        let source = step_source(step);
        if !sources.iter().any(|seen| seen.id == source.id) {
            sources.push(source);
        }
    }
    let rank = |source: &Source| source.kind.and_then(|kind| SUMMARY_ORDER.iter().position(|k| *k == kind)).unwrap_or(99);
    sources.sort_by_key(rank);
    sources.truncate(4);
    sources
}

fn thinking_heading(detail: &str) -> Option<String> {
    let lines: Vec<&str> = detail.split('\n').collect();
    let mut last = None;
    for (i, line) in lines.iter().enumerate() {
        let followed = i + 1 < lines.len();
        let bold = line.trim_end_matches([' ', '\t']);
        if let Some(inner) = bold.strip_prefix("**").and_then(|rest| rest.strip_suffix("**"))
            && !inner.is_empty()
            && !inner.contains('*')
        {
            last = Some(inner.to_owned());
            continue;
        }
        let hashes = line.chars().take_while(|c| *c == '#').count();
        if (1..=6).contains(&hashes) && followed {
            let rest = &line[hashes..];
            if rest.starts_with([' ', '\t']) && !rest.trim().is_empty() {
                last = Some(rest.trim_start().to_owned());
            }
        }
    }
    let heading = last?;
    let heading = heading.trim_end().trim_end_matches('#').trim().chars().take(200).collect::<String>();
    (!heading.is_empty()).then_some(heading)
}

const MILAGRE_VERBS: &[&str] = &[
    "show", "apply", "read", "list", "set", "update", "create", "delete", "remove", "start", "stop", "run", "send", "open", "close",
    "attach", "detach", "lease", "release", "link", "unlink", "fork", "edit", "respond", "answer", "reply", "resolve", "render", "preview",
    "inspect", "export", "validate", "search", "connect", "correct", "add", "rename",
];

fn milagre_title(name: &str, input: Option<&str>) -> String {
    if name == "skill_read" {
        let skill = input
            .and_then(|input| serde_json::from_str::<serde_json::Value>(input).ok())
            .and_then(|v| v["name"].as_str().map(str::to_owned));
        return skill.filter(|s| !s.is_empty()).map_or_else(|| "Milagre skill".into(), |skill| format!("Milagre {skill} skill"));
    }
    let mut words: Vec<&str> = name.split(['_', '-']).filter(|w| !w.is_empty()).collect();
    if words.len() > 1
        && words.last().is_some_and(|verb| MILAGRE_VERBS.contains(verb))
        && !["browser", "desktop", "simulator"].contains(&words[0])
        && let Some(verb) = words.pop()
    {
        words.insert(0, verb);
    }
    format!("Milagre {}", words.join(" "))
}

fn link_worktree_project(step: &ChatStep) -> Option<String> {
    if step.source_name.as_deref() != Some("link_worktree_create") {
        return None;
    }
    let project = step
        .input
        .as_deref()
        .and_then(|input| serde_json::from_str::<serde_json::Value>(input).ok())
        .and_then(|v| v["project"].as_str().map(|p| p.trim().to_owned()));
    Some(project.unwrap_or_default())
}

const PAST: [&str; 11] = ["Ran", "Read", "Edited", "Wrote", "Searched", "Used", "Fetched", "Listed", "Updated", "Saved", "Created"];
const PLAIN: [&str; 11] = ["Run", "Read", "Edit", "Write", "Search", "Use", "Fetch", "List", "Update", "Save", "Create"];
const PRESENT: [&str; 11] =
    ["Running", "Reading", "Editing", "Writing", "Searching", "Using", "Fetching", "Listing", "Updating", "Saving", "Creating"];

fn swap_verb(title: &str, to: &[&str; 11]) -> String {
    for (i, past) in PAST.iter().enumerate() {
        if let Some(rest) = title.strip_prefix(past)
            && !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_')
        {
            return format!("{}{rest}", to[i]);
        }
    }
    title.to_owned()
}

fn source_action(step: &ChatStep, title: &str) -> Option<String> {
    let name = step.source_name.as_deref()?;
    let rest = title.strip_prefix("Used ")?;
    if !rest.starts_with(|c: char| c == '`' || c.is_alphanumeric() || c == '_') {
        return None;
    }
    let verb = match name {
        "get_issue" => Some("Read issue"),
        "list_issues" => Some("Listed issues"),
        "search_issues" => Some("Searched issues"),
        "update_issue" => Some("Updated issue"),
        "save_issue" => Some("Saved issue"),
        "create_issue" => Some("Created issue"),
        _ => None,
    };
    let mut action = verb.map_or_else(|| capitalized(&name.replace(['_', '-'], " ")), str::to_owned);
    if verb.is_some() && step_source(step).linear {
        let key = step
            .input
            .as_deref()
            .and_then(|input| serde_json::from_str::<serde_json::Value>(input).ok())
            .and_then(|v| v["identifier"].as_str().or(v["id"].as_str()).map(str::to_owned))
            .filter(|key| {
                key.split_once('-').is_some_and(|(team, n)| !team.is_empty() && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
            });
        if let (Some(key), Some(stem)) = (key, action.strip_suffix("issue").map(str::to_owned)) {
            action = format!("{stem}`{key}`");
        }
    }
    let from = step.source_server.as_ref().map(|_| format!(" from {}", step_source(step).label)).unwrap_or_default();
    Some(format!("{action}{from}"))
}

/// `stepDisplayTitle`: past tense once done ("Ran `npm test`"), "-ing" while it runs, the plain verb while it waits
/// for approval; a thinking step running reads its last heading, a running command its description.
pub fn step_display_title(step: &ChatStep, running: bool, waiting: bool) -> String {
    if running && step.kind == Some(StepKind::Thinking) {
        return step.detail.as_deref().and_then(thinking_heading).unwrap_or_else(|| step.title.to_string());
    }
    if running
        && step.kind == Some(StepKind::Shell)
        && let Some(description) = step.description.as_deref().filter(|d| !d.is_empty())
    {
        return description.to_owned();
    }
    let mut title = if step.kind == Some(StepKind::Thinking) && step.duration_ms.is_some() && step.title.starts_with("Thought for ") {
        "Thought".to_owned()
    } else {
        step.title.to_string()
    };
    if let Some(project) = link_worktree_project(step) {
        title = if project.is_empty() { "Created Worktree".into() } else { format!("Created Worktree in {project}") };
    } else if step.source_server.as_deref() == Some("milagre") && title.starts_with("Used `") {
        return milagre_title(step.source_name.as_deref().unwrap_or_default(), step.input.as_deref());
    } else if let Some(action) = source_action(step, &title) {
        title = action;
    }
    if waiting && !running {
        title = swap_verb(&title, &PLAIN);
    }
    if running {
        title = swap_verb(&title, &PRESENT);
    }
    title
}

/// `formatStepDuration`: "640ms", "2.4s", "3m 5s".
pub fn format_step_duration(ms: f64) -> String {
    if !ms.is_finite() || ms < 0.0 {
        return String::new();
    }
    if ms < 1000.0 {
        return format!("{}ms", ms.round());
    }
    if ms < 60_000.0 {
        let tenths = format!("{:.1}", ms / 1000.0);
        return format!("{}s", tenths.strip_suffix(".0").unwrap_or(&tenths));
    }
    let seconds = (ms / 1000.0).floor() as u64;
    format!("{}m {}s", seconds / 60, seconds % 60)
}

/// `stepDuration`: a running step's time so far at `now`, else its own duration.
pub fn step_duration(step: &ChatStep, now: Millis) -> Option<String> {
    let text = if step.status == StepStatus::Running {
        format_step_duration((now - step.started_at?).max(0) as f64)
    } else {
        format_step_duration(step.duration_ms? as f64)
    };
    (!text.is_empty()).then_some(text)
}

/// `activityDuration`: wall time across the steps, never the sum of parallel calls; to `now` while it runs.
pub fn activity_duration(steps: &[ChatStep], active: bool, now: Millis) -> Option<String> {
    let start = steps.iter().filter_map(|step| step.started_at).min()?;
    let end = if active { now } else { steps.iter().filter_map(|step| step.ended_at).max()? };
    Some(format_step_duration((end - start).max(0) as f64)).filter(|text| !text.is_empty())
}

/// The step the running turn is on: the one waiting, else the last running call that isn't thinking.
pub fn current_step<'a>(steps: &'a [ChatStep], waiting: &[&str]) -> Option<&'a ChatStep> {
    let running: Vec<&ChatStep> = steps.iter().filter(|step| step.status == StepStatus::Running).collect();
    running
        .iter()
        .find(|step| waiting.contains(&step.id.as_ref()))
        .or_else(|| running.iter().rev().find(|step| step.kind != Some(StepKind::Thinking)))
        .or_else(|| running.last())
        .copied()
}

/// `stepSections`: what a step's detail shows, labelled: the command and its output, the input and output, the
/// changes.
pub struct Sections {
    pub input_label: &'static str,
    pub input: String,
    pub output_label: &'static str,
    pub output: String,
}

/// `stepSections`.
pub fn step_sections(step: &ChatStep) -> Sections {
    let text = step.detail.as_deref().unwrap_or_default();
    let console = matches!(step.kind, Some(StepKind::Shell | StepKind::Setup));
    if console && let Some(after) = text.strip_prefix("$ ") {
        if let Some(input) = step.input.as_deref()
            && let Some(output) = after.strip_prefix(input).and_then(|rest| rest.strip_prefix('\n'))
        {
            return Sections { input_label: "Command", input: input.to_owned(), output_label: "Output", output: console_output(output) };
        }
        let (input, output) = after.split_once('\n').unwrap_or((after, ""));
        return Sections { input_label: "Command", input: input.to_owned(), output_label: "Output", output: console_output(output) };
    }
    Sections {
        input_label: if console { "Command" } else { "Input" },
        input: step.input.as_deref().or(step.file.as_deref()).unwrap_or_default().to_owned(),
        output_label: if step.kind == Some(StepKind::Edit) { "Changes" } else { "Output" },
        output: text.to_owned(),
    }
}

/// A command's output without the blank lines between the command and what it printed.
fn console_output(output: &str) -> String {
    output.trim_start_matches(['\n', '\r']).to_owned()
}

/// The lines a unified diff adds and removes.
pub fn diff_counts(diff: &str) -> (usize, usize) {
    diff.lines().fold((0, 0), |(added, removed), line| {
        if line.starts_with("+++") || line.starts_with("---") {
            (added, removed)
        } else if line.starts_with('+') {
            (added + 1, removed)
        } else if line.starts_with('-') {
            (added, removed + 1)
        } else {
            (added, removed)
        }
    })
}

/// `StepIcon`: the icon of a step's source.
pub fn source_icon(source: &Source) -> &'static rune::Icon {
    use crate::icons;
    match source.kind {
        Some(StepKind::Shell | StepKind::Setup) => &icons::COMMAND_LINE,
        Some(StepKind::Edit) => &icons::PENCIL_EDIT_02,
        Some(StepKind::Read) => &icons::FILE_01,
        Some(StepKind::Search) => &icons::SEARCH_01,
        Some(StepKind::Thinking) => &icons::AI_BRAIN_01,
        Some(StepKind::Image) => &icons::IMAGE_01,
        Some(StepKind::Artifact) => &icons::PAINT_BOARD,
        Some(StepKind::Other) | None => &icons::WRENCH_01,
    }
}
