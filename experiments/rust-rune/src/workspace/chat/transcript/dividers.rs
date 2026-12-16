//! The words and pieces of each divider a message can be: a handoff, a compaction, a reload, an account switch, a
//! limit reset, a Routine's Run, a Link, a restore, an edit, a fork, a stopped babysitter and an attached Document. Sources:
//! `Handover.tsx` (`HandoffDivider`), `CompactionDivider.tsx`, `ChatReloadDivider.tsx`, `AccountSwitchDivider.tsx`,
//! `RoutineRunDivider.tsx`, `WorktreeLinkDivider.tsx`, `CheckpointRestoreDivider.tsx`, `MessageEditDivider.tsx`,
//! `BabysitStoppedDivider.tsx`, `documents/DocumentsDivider.tsx` in `apps/desktop/app/src/components/`, and their texts in `packages/shared/src/`.

use serde_json::Value;

use super::build::{Card, DividerKind, DividerPart};
use crate::data::{ChatContext, DividerStatus};
use crate::logic::usage::limit::{account_switch_text, limit_reset_text};
use crate::logic::usage::time::{SystemZone, Zone, local_time};
use crate::logic::usage::tokens::format_tokens;

use DividerPart::{Logo, Mono, Plain, Spinner, Strong, Warn};

fn card(kind: DividerKind, text: impl Into<String>, parts: Vec<DividerPart>) -> Card {
    Card::Divider { kind, text: text.into(), parts }
}

fn plural(n: u64, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

/// `routineRunText`'s clock: "14:05" in the computer's zone.
fn clock(at: i64, zone: &dyn Zone) -> String {
    let local = local_time(at, zone);
    format!("{:02}:{:02}", local.hour, local.minute)
}

fn handoff(context: &ChatContext) -> Option<Card> {
    let ChatContext::Handoff { from, to, status, .. } = context else { return None };
    let restored = from == to;
    let text = if restored {
        format!("Context restored to {}", to.name())
    } else {
        format!("Context handoff from {} to {}", from.name(), to.name())
    };
    let mut parts = Vec::new();
    if *status == DividerStatus::Preparing {
        parts.push(Spinner);
    }
    parts.push(Plain(if restored { "Context restored" } else { "Context handoff" }.into()));
    if !restored {
        parts.extend([Logo(*from), Plain(from.name().into()), Plain("→".into())]);
    }
    parts.extend([Logo(*to), Strong(to.name().into())]);
    if *status == DividerStatus::Failed {
        parts.push(Warn("· Handoff failed".into()));
    }
    Some(card(DividerKind::Handoff, text, parts))
}

fn compaction(status: DividerStatus, before: Option<u64>, after: Option<u64>) -> Card {
    let title = match status {
        DividerStatus::Preparing => "Compacting context",
        DividerStatus::Failed => "Compaction failed",
        DividerStatus::Done => "Context compacted",
    };
    let before = before.map(|n| format_tokens(n as f64));
    let after = after.filter(|_| status == DividerStatus::Done).map(|n| format_tokens(n as f64));
    let text = match (&before, &after) {
        (Some(b), Some(a)) => format!("{title}: {b} → {a}"),
        (Some(b), None) => format!("{title}: {b}"),
        _ => title.to_owned(),
    };
    let mut parts = Vec::new();
    if status == DividerStatus::Preparing {
        parts.push(Spinner);
    }
    parts.push(if status == DividerStatus::Failed { Warn(title.into()) } else { Plain(title.into()) });
    match (before, after) {
        (Some(b), Some(a)) => parts.extend([Mono(b), Mono("→".into()), Strong(a)]),
        (Some(b), None) => parts.push(Strong(b)),
        _ => {}
    }
    card(DividerKind::Compaction, text, parts)
}

fn babysit_why(raw: &Value) -> Option<String> {
    let n = |name: &str, default: u64| raw.get(name).and_then(Value::as_u64).unwrap_or(default);
    Some(match raw.get("reason")?.as_str()? {
        "merged" => "merged".into(),
        "closed" => "closed".into(),
        "green" => "checks pass and it's approved".into(),
        "failures" => format!("the same problem failed {}", plural(n("times", 3), "time")),
        "expired" => format!("watched for {}", plural(n("days", 7), "day")),
        "own-rule" => "your own stop rule held".into(),
        "deleted" => "its Heartbeat was deleted".into(),
        _ => return None,
    })
}

/// `worktreeLinkLabel` and `worktreeLinkText`.
fn linked(raw: &Value) -> Card {
    let branches: Vec<&str> =
        raw.get("branches").and_then(Value::as_array).map(|b| b.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let same = raw.get("sameProject").and_then(Value::as_bool).unwrap_or(false);
    let project = raw.pointer("/project/name").and_then(Value::as_str).unwrap_or_default();
    let several = branches.len() > 1;
    let first = branches.first().copied().unwrap_or_default();
    let (lead, project, detail) = if same {
        (
            Some(if several { format!("{} Worktrees", branches.len()) } else { "Worktree".into() }),
            None,
            (!several).then(|| first.to_owned()),
        )
    } else {
        (None, Some(project.to_owned()), Some(if several { format!("· {} Worktrees", branches.len()) } else { first.to_owned() }))
    };
    let name: Vec<&str> =
        [lead.as_deref(), project.as_deref(), detail.as_deref()].into_iter().flatten().filter(|s| !s.is_empty()).collect();
    let text = format!("Linked to {}{}", name.join(" "), if same { " in this Project" } else { "" });
    let mut parts = vec![Plain(lead.map_or_else(|| "Linked to".into(), |lead| format!("Linked to {lead}")))];
    if let Some(project) = project {
        parts.push(Strong(project));
    }
    if let Some(detail) = detail.filter(|d| !d.is_empty()) {
        parts.push(if same { Strong(detail) } else { Mono(detail) });
    }
    if same {
        parts.push(Plain("in this Project".into()));
    }
    card(DividerKind::Linked, text, parts)
}

fn other(kind: &str, raw: &Value) -> Option<Card> {
    let text = |name: &str| raw.get(name).and_then(Value::as_str).unwrap_or_default().to_owned();
    Some(match kind {
        "worktree-linked" => linked(raw),
        "checkpoint-restore" => {
            let redo = raw.get("redo").and_then(Value::as_bool).unwrap_or(false);
            let files = plural(raw.get("restored").and_then(Value::as_u64).unwrap_or(0), "file");
            let line = format!("{} {files}", if redo { "Redid" } else { "Undid" });
            card(DividerKind::Restore, line.clone(), vec![Plain(line)])
        }
        "message-edit" => {
            let n = |name: &str| raw.get(name).and_then(Value::as_u64).filter(|n| *n > 0);
            let pieces = [
                Some("Edited".to_owned()),
                n("removed").map(|n| format!("removed {}", plural(n, "message"))),
                n("restored").map(|n| format!("undid {}", plural(n, "file"))),
                raw.get("newSession").and_then(Value::as_bool).filter(|b| *b).map(|_| "new session".to_owned()),
            ];
            let line = pieces.into_iter().flatten().collect::<Vec<_>>().join(" · ");
            card(DividerKind::Edit, line.clone(), vec![Plain(line)])
        }
        "chat-fork" => {
            let line = format!("Forked from {}", text("title"));
            card(DividerKind::Fork, line.clone(), vec![Plain(line)])
        }
        "documents" => {
            let line = crate::logic::documents::divider_text(&text("change"), &text("title"), &text("url"));
            card(DividerKind::Document, line.clone(), vec![Plain(line)])
        }
        "babysit-stopped" => {
            let pr = raw.get("pr").and_then(Value::as_u64).unwrap_or(0);
            let line = match babysit_why(raw) {
                Some(why) => format!("Stopped babysitting PR #{pr}: {why}."),
                None => format!("Stopped babysitting PR #{pr}."),
            };
            card(DividerKind::Babysit, line.clone(), vec![Plain(line)])
        }
        _ => return None,
    })
}

/// The divider a message is, if it is one: such a message draws as its divider alone.
pub fn divider(context: &ChatContext) -> Option<Card> {
    let plain = |kind: DividerKind, line: String| card(kind, line.clone(), vec![Plain(line)]);
    Some(match context {
        ChatContext::Handoff { .. } => handoff(context)?,
        ChatContext::Compaction { status, before, after, .. } => compaction(*status, *before, *after),
        ChatContext::Reload => plain(DividerKind::Reload, "Chat reloaded".into()),
        ChatContext::AccountSwitch { label, .. } => {
            card(DividerKind::AccountSwitch, account_switch_text(label), vec![Plain("Switched to".into()), Strong(label.to_string())])
        }
        ChatContext::LimitReset => plain(DividerKind::LimitReset, limit_reset_text().into()),
        ChatContext::RoutineRun { label, at, quiet, .. } => {
            let time = clock(*at, &SystemZone);
            let line = if *quiet { format!("{time} · quiet") } else { format!("{} · {time}", label.as_deref().unwrap_or("Heartbeat")) };
            plain(DividerKind::Routine, line)
        }
        ChatContext::Other { kind, raw } => other(kind, raw)?,
        _ => return None,
    })
}
