//! Done when (`DoneWhen.tsx`, and the checks half of `@milagre/shared/orchestrator`): the brief's done conditions,
//! folded to one row on the start card. Open, the owner can remove and add checks until the task starts, each saved
//! with `orchestrator:task:checks [taskId, change]`.

use rune::{El, TextEdit, Tx, col, el, row, text};
use serde_json::{Value, json};

use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::field::entry;

/// `BRIEF_CHECKS_MAX`.
pub const MAX: usize = 6;
/// `RULE_MAX` and the longest look.
pub const RULE_MAX: usize = 1000;
pub const LOOK_MAX: usize = 300;
pub const NOTE: &str = "The agent must show each check passing. You can change them until it starts.";

/// One thing that must hold for a task to be done: a rule is a command run in the Worktree, a look a claim shown with
/// evidence.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Check {
    /// `rule` or `look`.
    pub kind: String,
    pub text: String,
    pub expect: String,
}

impl Check {
    pub fn rule(&self) -> bool {
        self.kind == "rule"
    }
}

fn one_line(value: &str, max: usize) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

fn check(raw: &Value) -> Option<Check> {
    let (source, value) = ["text", "command", "claim"]
        .into_iter()
        .find_map(|key| Some((key, raw.get(key)?.as_str()?.trim())).filter(|(_, v)| !v.is_empty()))?;
    let kind = match raw["kind"].as_str() {
        Some(kind @ ("rule" | "look")) => kind,
        _ if source == "command" => "rule",
        _ => "look",
    };
    let expect = one_line(raw["expect"].as_str().unwrap_or_default(), 200);
    if kind == "rule" {
        return (value.chars().count() <= RULE_MAX).then(|| Check { kind: kind.into(), text: value.into(), expect });
    }
    Some(Check { kind: kind.into(), text: one_line(value, LOOK_MAX), expect })
}

/// `normalizeBriefChecks`: valid checks, each once, at most [`MAX`].
pub fn normalize(raw: Option<&Value>) -> Vec<Check> {
    let mut seen: Vec<String> = Vec::new();
    raw.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(check)
        .filter(|check| {
            let fresh = !seen.contains(&check.text);
            seen.push(check.text.clone());
            fresh
        })
        .take(MAX)
        .collect()
}

/// `checkProblem`: why the owner can't add this check, or `None`.
pub fn problem(kind: &str, typed: &str, checks: &[Check]) -> Option<String> {
    let value = typed.trim();
    let length = value.chars().count();
    if value.is_empty() {
        return Some("Type a check.".into());
    }
    if kind == "rule" && length > RULE_MAX {
        return Some(format!("A rule can be at most {RULE_MAX} characters."));
    }
    if kind != "rule" && length > LOOK_MAX {
        return Some(format!("A look can be at most {LOOK_MAX} characters."));
    }
    if checks.len() >= MAX {
        return Some(format!("A task can have at most {MAX} checks."));
    }
    let normalized = check(&json!({ "kind": kind, "text": typed }))?;
    checks.iter().any(|existing| existing.text == normalized.text).then(|| "That check is already there.".into())
}

fn counted(count: usize, one: &str) -> String {
    format!("{count} {one}{}", if count == 1 { "" } else { "s" })
}

/// `checksSummary`: the folded row's title and what kinds of checks it holds.
pub fn summary(checks: &[Check]) -> (String, String) {
    let rules = checks.iter().filter(|check| check.rule()).count();
    let looks = checks.len() - rules;
    let title = if checks.len() == 1 { "Done when 1 check passes".into() } else { format!("Done when {} checks pass", checks.len()) };
    let detail = [(rules > 0).then(|| counted(rules, "rule")), (looks > 0).then(|| counted(looks, "look"))]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" \u{b7} ");
    (title, detail)
}

/// `checksEditable`: only before the task starts.
pub fn editable(state: &str) -> bool {
    ["waiting", "needs-answer", "needs-project"].contains(&state)
}

/// What the Add a check row holds for one task.
#[derive(Clone, Debug, Default)]
pub struct Draft {
    pub edit: TextEdit,
    pub rule: bool,
    pub error: Option<String>,
}

impl State {
    fn check_draft(&mut self, task: &str) -> &mut Draft {
        self.angelo.check_drafts.entry(task.to_owned()).or_default()
    }

    /// `changeTaskChecks`: one edit to a task's checks, applied on the host to its latest list.
    pub fn angelo_change_checks(&mut self, task: &str, change: Value, added: bool) {
        let id = task.to_owned();
        let sent = change.get("add").and_then(|add| add["text"].as_str()).map(str::to_owned);
        self.settings_request(
            format!("angelo/checks/{task}"),
            LOCAL,
            "orchestrator:task:checks",
            json!([task, change]),
            move |s, answer| {
                match answer {
                    Ok(_) => {
                        let draft = s.check_draft(&id);
                        draft.error = None;
                        if added && sent.as_deref() == Some(draft.edit.text.as_str()) {
                            draft.edit = TextEdit::new("");
                            draft.edit.focused = true;
                        }
                    }
                    Err(error) => s.check_draft(&id).error = Some(error.to_string()),
                }
                s.angelo_read();
            },
        );
    }

    /// Enter in Add a check.
    pub fn angelo_add_check(&mut self, task: &str, checks: &[Check]) {
        let draft = self.check_draft(task).clone();
        if draft.edit.text.trim().is_empty() {
            return;
        }
        let kind = if draft.rule { "rule" } else { "look" };
        if let Some(problem) = problem(kind, &draft.edit.text, checks) {
            self.check_draft(task).error = Some(problem);
            return;
        }
        self.check_draft(task).error = None;
        self.angelo_change_checks(task, json!({ "add": { "kind": kind, "text": draft.edit.text, "expect": "" } }), true);
    }
}

fn check_row(look: Look, key: &str, check: &Check, remove: Option<El>) -> El {
    let t = look.t;
    let rule = check.rule();
    let kind = row()
        .h(20.0)
        .w(64.0)
        .gap(4.0)
        .center()
        .radius(RADIUS_CHIP)
        .fill(t.field)
        .child(icons::glyph(if rule { &icons::COMMAND_LINE } else { &icons::VIEW }, IconSize::S12, t.ink2))
        .child(text(if rule { "Rule" } else { "Look" }).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2));
    let words = if rule {
        text(check.text.clone()).font(look.ap.code()).color(t.ink).wrap()
    } else {
        text(check.text.clone()).font(look.ui(TEXT_13)).color(t.ink).wrap()
    };
    row()
        .key(key.to_owned())
        .w_full()
        .px(12.0)
        .py(10.0)
        .gap(10.0)
        .items_start()
        .hover_group()
        .hover_fill(t.hover)
        .child(kind.mt(1.0))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(words)
                .children((!check.expect.is_empty()).then(|| text(check.expect.clone()).font(look.ui(TEXT_12)).color(t.ink3).wrap())),
        )
        .children(remove.map(|button| button.group_opacity(0.0, 1.0)))
}

fn add_row(s: &State, look: Look, key: &str, task: &str, checks: &[Check]) -> El {
    let t = look.t;
    let draft = s.angelo.check_drafts.get(task).cloned().unwrap_or_default();
    let (placeholder, style) = if draft.rule {
        ("A command that exits 0 when it holds", look.ap.code())
    } else {
        ("Add a check", look.ui(crate::theme::typography::weight(TEXT_13, crate::theme::typography::REGULAR)))
    };
    let (edit_id, submit_id, kind_id) = (task.to_owned(), task.to_owned(), task.to_owned());
    let input = entry(look, &draft.edit, style, placeholder)
        .key(format!("{key}/input"))
        .label("Add a check")
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(move |s: &mut State| &mut s.check_draft(&edit_id).edit);
    let checks = checks.to_vec();
    let input = input.on_submit(move |s: &mut State, _: &mut Tx| s.angelo_add_check(&submit_id, &checks));
    let boxed = row()
        .grow(1.0)
        .min_w(0.0)
        .h(28.0)
        .px(8.0)
        .center_y()
        .radius(crate::theme::metrics::RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, if draft.error.is_some() { t.red } else { t.line_strong })
        .child(input);
    row().w_full().px(12.0).py(8.0).gap(8.0).center_y().child(icons::glyph(&icons::PLUS_SIGN, IconSize::S14, t.ink3)).child(boxed).child(
        segmented(
            look,
            &format!("{key}/kind"),
            "Kind of check",
            &["Look", "Rule"],
            usize::from(draft.rule),
            SegmentSize::Small,
            move |s: &mut State, i, _| s.check_draft(&kind_id).rule = i == 1,
        ),
    )
}

/// The brief's done conditions, folded to one row; open, the owner can remove and add checks until the task starts.
pub fn done_when(s: &State, look: Look, key: &str, checks: &[Check], task: Option<&str>, may_edit: bool) -> Option<El> {
    if checks.is_empty() && !may_edit {
        return None;
    }
    let t = look.t;
    let toggle = format!("{key}/checks");
    let open = s.angelo.expanded.contains(&toggle);
    let (title, detail) = summary(checks);
    let title = if checks.is_empty() { "No checks yet".to_owned() } else { title };
    let state = toggle.clone();
    let header = row()
        .key(toggle.clone())
        .role("button")
        .label(title.clone())
        .expanded(open)
        .focusable(true)
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .hover(t.hover)
        .child(icons::glyph(&icons::CHECK_LIST, IconSize::S16, t.ink2))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                .children((!detail.is_empty()).then(|| text(detail).font(look.ui(TEXT_12)).color(t.ink3).truncate())),
        )
        .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S16, t.ink3))
        .on_press(move |s: &mut State| super::thread::toggled(s, &state));
    let mut card = col()
        .key(format!("{key}/done-when"))
        .w_full()
        .mt(12.0)
        .radius(RADIUS_CARD)
        .fill(t.inset)
        .border(1.0, t.line)
        .clip_rounded(RADIUS_CARD);
    card = card.child(header);
    if !open {
        return Some(card);
    }
    let line = || el().h(1.0).w_full().fill(t.line);
    card = card.child(line());
    for (index, item) in checks.iter().enumerate() {
        if index > 0 {
            card = card.child(line());
        }
        let remove = task.filter(|_| may_edit).map(|id| {
            let (id, text) = (id.to_owned(), item.text.clone());
            IconButton::new(format!("{key}/check/{index}/remove"), &icons::CANCEL_01, format!("Remove {}", item.text))
                .size(IconSide::S24)
                .on_press(move |s: &mut State, _: &mut Tx| s.angelo_change_checks(&id, json!({ "remove": text }), false))
                .build(look)
        });
        card = card.child(check_row(look, &format!("{key}/check/{index}"), item, remove));
    }
    if let (Some(id), true) = (task, may_edit && checks.len() < MAX) {
        if !checks.is_empty() {
            card = card.child(line());
        }
        card = card.child(add_row(s, look, &format!("{key}/add"), id, checks));
    }
    if may_edit {
        card = card.child(line()).child(text(NOTE).font(look.ui(TEXT_12)).color(t.ink3).wrap().px(12.0).py(8.0));
    }
    if let Some(error) = task.and_then(|id| s.angelo.check_drafts.get(id)).and_then(|draft| draft.error.clone()) {
        card = card.child(text(error).font(look.ui(TEXT_12)).color(t.red_ink).wrap().px(12.0).pb(8.0).role("alert"));
    }
    Some(card)
}
