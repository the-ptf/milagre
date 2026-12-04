//! The words of a reply's activity: the fold's one-line summary, a step's title and source, and durations. Sources:
//! `activitySummary`, `formatDuration`, `stepDisplayTitle`, `stepSource` and `creditsText` in
//! `apps/desktop/app/src/chat/activity.ts`; ported from `rust-gpui/src/workspace/chat/transcript/summary.rs`.

use std::collections::BTreeSet;

use crate::data::{ChatStep, Millis, StepKind, StepStatus};

fn count(n: usize, one: &str, many: &str) -> String {
    if n == 1 { one.to_owned() } else { many.replace('#', &n.to_string()) }
}

/// `formatDuration`: whole seconds under a minute ("13s"), then minutes and seconds ("2m 14s"); never 0s.
pub fn format_duration(ms: f64) -> String {
    let seconds = (ms / 1000.0).round().max(1.0) as u64;
    if seconds < 60 { format!("{seconds}s") } else { format!("{}m {}s", seconds / 60, seconds % 60) }
}

/// `creditsText`: Kiro's cost of a turn.
pub fn credits_text(credits: f64) -> String {
    let rounded = (credits * 100.0).round() / 100.0;
    if (rounded - 1.0).abs() < f64::EPSILON { "1 credit".into() } else { format!("{rounded} credits") }
}

/// `activitySummary`: "Thought for 13s · read 8 files · ran 2 commands", and how many steps failed. Setup steps
/// don't count; reads and edits count distinct titles.
pub fn activity_summary(all: &[ChatStep], credits: Option<f64>) -> (String, usize) {
    let steps: Vec<&ChatStep> = all.iter().filter(|step| step.kind != Some(StepKind::Setup)).collect();
    let of = |kind: StepKind| steps.iter().filter(move |step| step.kind == Some(kind)).copied().collect::<Vec<_>>();
    let files = |kind: StepKind| of(kind).iter().map(|step| step.title.clone()).collect::<BTreeSet<_>>().len();
    let thinking = of(StepKind::Thinking);
    let thinking_ms: u64 = thinking.iter().map(|step| step.duration_ms.unwrap_or(0)).sum();
    let tools = of(StepKind::Other).len() + of(StepKind::Image).len() + of(StepKind::Artifact).len();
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
        match tools {
            0 => String::new(),
            n => count(n, "used 1 tool", "used # tools"),
        },
        credits.filter(|c| c.is_finite()).map(credits_text).unwrap_or_default(),
    ];
    let text = parts.iter().filter(|part| !part.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
    let mut chars = text.chars();
    let text = chars.next().map(|first| first.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default();
    (text, steps.iter().filter(|step| step.status == StepStatus::Failed).count())
}

/// `titleSpans`: a step title split on backticks, each part with whether it is code.
pub fn title_spans(title: &str) -> Vec<(String, bool)> {
    title.split('`').enumerate().filter(|(_, part)| !part.is_empty()).map(|(i, part)| (part.to_owned(), i % 2 == 1)).collect()
}

/// `stepDisplayTitle`: a running step reads in the present ("Running `npm test`"), an MCP call names its server
/// ("Linear · get_issue MIL-412").
pub fn step_display_title(step: &ChatStep, running: bool) -> String {
    let title = step.title.to_string();
    if let Some(server) = step.source_server.as_deref() {
        let mut chars = server.chars();
        let server = chars.next().map(|first| first.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default();
        return format!("{server} · {title}");
    }
    if !running {
        return title;
    }
    for (past, present) in
        [("Ran ", "Running "), ("Run ", "Running "), ("Read ", "Reading "), ("Edited ", "Editing "), ("Searched ", "Searching ")]
    {
        if let Some(rest) = title.strip_prefix(past) {
            return format!("{present}{rest}");
        }
    }
    title
}

/// `formatStepDuration`: a step's own time, "<1s" for the quick ones.
pub fn format_step_duration(ms: f64) -> String {
    if ms < 1000.0 { "<1s".into() } else { format_duration(ms) }
}

/// How long a step took, or has run so far at `now`.
pub fn step_duration(step: &ChatStep, now: Millis) -> Option<String> {
    if let Some(ms) = step.duration_ms {
        return Some(format_step_duration(ms as f64));
    }
    let start = step.started_at?;
    let end = step.ended_at.unwrap_or(now);
    (end > start).then(|| format_step_duration((end - start) as f64))
}

/// The fold's time: first start to last end, or to `now` while it runs.
pub fn activity_duration(steps: &[ChatStep], running: bool, now: Millis) -> Option<String> {
    let start = steps.iter().filter_map(|step| step.started_at).min()?;
    let end = if running {
        now
    } else {
        steps.iter().filter_map(|step| step.ended_at.or_else(|| Some(step.started_at? + step.duration_ms? as i64))).max()?
    };
    (end > start).then(|| format_duration((end - start) as f64))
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

/// The icon of a step kind.
pub fn step_icon(kind: Option<StepKind>) -> &'static rune::Icon {
    use crate::icons;
    match kind {
        Some(StepKind::Shell) => &icons::COMMAND_LINE,
        Some(StepKind::Edit) => &icons::FILE_EDIT,
        Some(StepKind::Read) => &icons::FILE_01,
        Some(StepKind::Search) => &icons::SEARCH_01,
        Some(StepKind::Thinking) => &icons::AI_BRAIN_01,
        Some(StepKind::Setup) => &icons::SETTINGS_01,
        Some(StepKind::Image) => &icons::IMAGE_01,
        Some(StepKind::Artifact) => &icons::PAINT_BOARD,
        Some(StepKind::Other) | None => &icons::WRENCH_01,
    }
}
